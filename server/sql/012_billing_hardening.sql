-- Accounting numbers are per mall and without gaps. An identity column is shared by all malls and skips a number
-- on every refused payment. The mall's own books and ICON's invoices to that mall are separate series.
-- Documents that already exist keep the number they were issued with.
CREATE TABLE billing_series (
 mall_id uuid REFERENCES mall, kind text CHECK(kind IN ('invoice','receipt')), saas boolean,
 last bigint NOT NULL, PRIMARY KEY(mall_id,kind,saas)
);
ALTER TABLE billing_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_series FORCE ROW LEVEL SECURITY;
DO $$ BEGIN EXECUTE format('CREATE POLICY bootstrap ON billing_series TO %I USING (true)',current_user); END $$;
ALTER TABLE billing_invoice ALTER number DROP IDENTITY, DROP CONSTRAINT billing_invoice_number_key,
 ADD saas boolean GENERATED ALWAYS AS (store_id IS NULL) STORED, ADD issuer text, ADD party text;
ALTER TABLE billing_posting ALTER number DROP IDENTITY, DROP CONSTRAINT billing_posting_number_key, ADD saas boolean;
-- A printed document keeps the names it was issued with, even after a store or mall is renamed.
ALTER TABLE billing_invoice DISABLE TRIGGER USER;
ALTER TABLE billing_posting DISABLE TRIGGER USER;
UPDATE billing_invoice i SET issuer=CASE WHEN i.store_id IS NULL THEN 'ICON AI' ELSE m.name END,
 party=CASE WHEN i.store_id IS NULL THEN m.name ELSE (SELECT s.name FROM store s WHERE s.mall_id=i.mall_id AND s.id=i.store_id) END
 FROM mall m WHERE m.id=i.mall_id;
UPDATE billing_posting p SET saas=i.saas FROM billing_invoice i WHERE i.mall_id=p.mall_id AND i.id=p.invoice_id;
ALTER TABLE billing_invoice ENABLE TRIGGER USER;
ALTER TABLE billing_posting ENABLE TRIGGER USER;
ALTER TABLE billing_invoice ALTER issuer SET NOT NULL, ALTER party SET NOT NULL, ADD UNIQUE(mall_id,saas,number);
ALTER TABLE billing_posting ALTER saas SET NOT NULL, ADD UNIQUE(mall_id,saas,number);
INSERT INTO billing_series SELECT mall_id,'invoice',saas,max(number) FROM billing_invoice GROUP BY mall_id,saas;
INSERT INTO billing_series SELECT mall_id,'receipt',saas,max(number) FROM billing_posting GROUP BY mall_id,saas;

-- The counter row is locked until commit, so a rollback returns the number and parallel writers queue for it.
CREATE FUNCTION issue_document() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE series text := TG_ARGV[0]; own boolean;
BEGIN
 IF series='invoice' THEN
  own := NEW.store_id IS NULL;
  SELECT CASE WHEN own THEN 'ICON AI' ELSE m.name END,
   CASE WHEN own THEN m.name ELSE (SELECT s.name FROM store s WHERE s.mall_id=NEW.mall_id AND s.id=NEW.store_id) END
   INTO NEW.issuer,NEW.party FROM mall m WHERE m.id=NEW.mall_id;
 ELSE
  SELECT i.store_id IS NULL INTO STRICT own FROM billing_invoice i WHERE i.mall_id=NEW.mall_id AND i.id=NEW.invoice_id;
  NEW.saas := own;
 END IF;
 INSERT INTO billing_series AS b VALUES(NEW.mall_id,series,own,1)
  ON CONFLICT(mall_id,kind,saas) DO UPDATE SET last=b.last+1 RETURNING last INTO NEW.number;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION issue_document() FROM PUBLIC;
CREATE TRIGGER register_invoice BEFORE INSERT ON billing_invoice FOR EACH ROW EXECUTE FUNCTION issue_document('invoice');
-- Fires after payment_limit, which locks the invoice first.
CREATE TRIGGER receipt_number BEFORE INSERT ON billing_posting FOR EACH ROW EXECUTE FUNCTION issue_document('receipt');

-- The same transfer typed with Arabic digits, spaces or dashes is still the same transfer.
CREATE FUNCTION bank_key(v text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(nullif(regexp_replace(k,'[[:space:]._/\\-]+','','g'),''),k)
 FROM (SELECT upper(translate(btrim(v),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789')) k) x $$;
CREATE TEMP TABLE old_reference ON COMMIT DROP AS SELECT * FROM bank_reference;
DELETE FROM bank_reference;
INSERT INTO bank_reference SELECT mall_id,bank_key(reference),payment_id FROM old_reference ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION post_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.method='bank' THEN
  IF NEW.reverses IS NULL THEN
   INSERT INTO bank_reference VALUES(NEW.mall_id,bank_key(NEW.reference),NEW.id);
  ELSE
   DELETE FROM bank_reference WHERE mall_id=NEW.mall_id AND payment_id=NEW.reverses;
  END IF;
 END IF;
 UPDATE billing_invoice SET revision=revision+1 WHERE mall_id=NEW.mall_id AND id=NEW.invoice_id;
 RETURN NEW;
END $$;

-- A renewal cancelled by mistake must not block the correct one.
ALTER TABLE catalog_grant DROP CONSTRAINT catalog_grant_mall_id_previous_id_key;
CREATE UNIQUE INDEX one_renewal ON catalog_grant(mall_id,previous_id) WHERE state<>'cancelled';

-- Ask each access question once per statement, not once per row.
ALTER POLICY plan_read ON store_plan USING (mall_id=scope_id('mall') AND
 ((SELECT billing_access('subs',false)) OR (SELECT billing_access('m.billing',false)) AND active));
ALTER POLICY plan_admin ON store_plan USING (mall_id=scope_id('mall') AND (SELECT billing_access('subs',true)));
ALTER POLICY terms_read ON catalog_grant USING (mall_id=scope_id('mall') AND
 ((SELECT billing_access('subs',false)) OR (store_id=scope_id('store') AND (SELECT billing_access('m.billing',false)))));
ALTER POLICY terms_admin ON catalog_grant USING (mall_id=scope_id('mall') AND (SELECT billing_access('subs',true)));
ALTER POLICY invoice_read ON billing_invoice USING (mall_id=scope_id('mall') AND
 CASE WHEN store_id IS NULL THEN (SELECT billing_platform()) ELSE (SELECT billing_access('finance',false))
 OR (store_id=scope_id('store') AND (SELECT billing_access('m.billing',false)))
 OR (term_id IS NOT NULL AND (SELECT billing_access('subs',false))) END);
ALTER POLICY invoice_revision ON billing_invoice USING (mall_id=scope_id('mall') AND
 CASE WHEN store_id IS NULL THEN (SELECT billing_platform()) ELSE (SELECT billing_access('finance',true)) END);
ALTER POLICY receipt_read ON billing_posting USING (mall_id=scope_id('mall') AND
 ((SELECT billing_platform()) OR (SELECT billing_access('finance',false)) OR (SELECT billing_access('m.billing',false)))
 AND EXISTS(SELECT FROM billing_invoice i WHERE i.mall_id=billing_posting.mall_id AND i.id=invoice_id));
