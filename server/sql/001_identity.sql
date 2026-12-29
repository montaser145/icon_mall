-- Better Auth core + phone number and TOTP. No public sign-up route.
CREATE TABLE "user" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false, image text,
  "phoneNumber" text NOT NULL UNIQUE CHECK ("phoneNumber" ~ '^05[0-9]{8}$'),
  "phoneNumberVerified" boolean DEFAULT false, "twoFactorEnabled" boolean DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "account" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "userId" uuid NOT NULL REFERENCES "user" ON DELETE CASCADE,
  "accountId" text NOT NULL, "providerId" text NOT NULL, password text,
  "accessToken" text, "refreshToken" text, "idToken" text, "scope" text,
  "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("providerId","accountId")
);
CREATE INDEX auth_account_user ON "account" ("userId");
CREATE TABLE "session" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "userId" uuid NOT NULL REFERENCES "user" ON DELETE CASCADE,
  token text NOT NULL UNIQUE, "expiresAt" timestamptz NOT NULL, "ipAddress" text, "userAgent" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_session_user ON "session" ("userId");
CREATE TABLE verification (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), identifier text NOT NULL, value text NOT NULL, "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_identifier ON verification(identifier);
CREATE TABLE "twoFactor" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "userId" uuid NOT NULL UNIQUE REFERENCES "user" ON DELETE CASCADE,
  secret text NOT NULL, "backupCodes" text NOT NULL, verified boolean DEFAULT true,
  "failedVerificationCount" integer DEFAULT 0, "lockedUntil" timestamptz
);
CREATE TABLE principal (
  id uuid PRIMARY KEY REFERENCES "user" ON DELETE RESTRICT,
  active boolean NOT NULL DEFAULT true, platform_owner boolean NOT NULL DEFAULT false,
  contact_email text, notify jsonb NOT NULL DEFAULT '{}', revision integer NOT NULL DEFAULT 1
);
CREATE TABLE mall (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, timezone text NOT NULL DEFAULT 'Asia/Hebron',
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE store (
  mall_id uuid NOT NULL REFERENCES mall, id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL, active boolean NOT NULL DEFAULT true, PRIMARY KEY(mall_id,id)
);
CREATE TABLE membership (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES principal,
  mall_id uuid NOT NULL REFERENCES mall, store_id uuid, role text NOT NULL,
  permissions text[], active boolean NOT NULL DEFAULT true, revision integer NOT NULL DEFAULT 1,
  FOREIGN KEY (mall_id,store_id) REFERENCES store,
  UNIQUE NULLS NOT DISTINCT (user_id,mall_id,store_id),
  CHECK ((store_id IS NULL AND role IN ('admin','finance','moderator'))
      OR (store_id IS NOT NULL AND role IN ('owner','employee','cashier')))
);
CREATE INDEX membership_scope ON membership(mall_id,store_id);
CREATE TABLE auth_context (
  session_id uuid PRIMARY KEY REFERENCES "session" ON DELETE CASCADE,
  selection uuid REFERENCES membership, assured boolean NOT NULL DEFAULT false,
  preview_mall uuid REFERENCES mall, preview_until timestamptz,
  CHECK ((preview_mall IS NULL) = (preview_until IS NULL))
);
CREATE TABLE login_challenge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), phone text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 0
);
CREATE TABLE access_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), at timestamptz NOT NULL DEFAULT now(),
  actor uuid NOT NULL REFERENCES principal, mall_id uuid REFERENCES mall,
  action text NOT NULL, target uuid, details jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE command_result (
  actor uuid NOT NULL REFERENCES principal, scope uuid NOT NULL, operation text NOT NULL,
  nonce text NOT NULL, digest text NOT NULL, result jsonb, at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor, scope, operation, nonce)
);
CREATE TABLE guest (
  mall_id uuid NOT NULL REFERENCES mall, id uuid NOT NULL DEFAULT gen_random_uuid(),
  subject text NOT NULL, PRIMARY KEY (mall_id,id), UNIQUE(mall_id,subject)
);
CREATE TABLE guest_session (
  mall_id uuid NOT NULL, visitor_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  token_digest text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz,
  PRIMARY KEY(mall_id,id), FOREIGN KEY(mall_id,visitor_id) REFERENCES guest
);
CREATE TABLE login_limit (
  bucket text PRIMARY KEY, hits integer NOT NULL, until_at timestamptz NOT NULL
);
