import { useEffect, useRef, useState } from 'react';
import { Art, Icon } from '../ui/art';
import { TourCover } from '../ui/TourCover';
import { getLang, n, t } from '../i18n';
import { api, ApiFault } from './api';
import { askAgent } from './ask';
import type { Results } from './directoryTypes';
import { ItemTile } from './ItemTile';
import { drawing } from './picture';
import { StoreRow } from './StoreRow';
import { useImpressions, useShelf } from './shelf';
import type { usePersonal } from './Personal';

function Question() {
  const [q, type] = useState('');
  return (
    <form
      className="say"
      onSubmit={(e) => {
        e.preventDefault();
        askAgent(q);
      }}
    >
      <label className="vh" htmlFor="hq">
        {t('اسأل المساعد', 'Ask the assistant')}
      </label>
      <input
        id="hq"
        dir="auto"
        maxLength={400}
        autoComplete="off"
        enterKeyHint="send"
        value={q}
        placeholder={t('احكيلي شو بدك وكم معك', 'Ask about stores or offers')}
        onChange={(e) => type(e.target.value)}
      />
      <button type="submit" aria-label={t('اسأل', 'Ask')}>
        <Icon k={getLang() === 'ar' ? 'send' : 'sendr'} />
      </button>
    </form>
  );
}
export default function VisitorHome({
  base,
  mallName,
  model,
  expired,
}: {
  base: string;
  mallName: string;
  model: ReturnType<typeof usePersonal>;
  expired: () => void;
}) {
  const [mall, set] = useState<Results>();
  useEffect(() => {
    const c = new AbortController();
    api<Results>(base + '/directory', { signal: c.signal })
      .then((data) => !c.signal.aborted && set(data))
      // Without a published directory the rest of the page still works.
      .catch((e) => !c.signal.aborted && e instanceof ApiFault && e.status === 401 && expired());
    return () => c.abort();
  }, [base, expired]);
  const { page } = useShelf(base + '/catalog?kind=offer', expired);
  const rail = useRef<HTMLDivElement>(null);
  useImpressions(base, page, rail);
  const offers = page?.items.slice(0, 8) ?? [];
  const here = mall?.location;
  const floor = (id: string) => mall?.floors.find((f) => f.id === id);
  const favorites = model.data?.favorites ?? [];
  // One of each kind of place on the visitor's floor first, then the rest of the mall.
  const places = [...(mall?.places ?? [])]
    .sort((a, b) => Number(b.floorId === here?.floorId) - Number(a.floorId === here?.floorId))
    .filter((p, i, all) => all.findIndex((x) => x.name.ar === p.name.ar) === i)
    .slice(0, 8);
  const open = () => {
    location.hash = 'v-map';
  };
  const suggestions: [string, string][] = [
    ['pizza', t('بيتزا بأقل من 80 شيكل', 'Pizza under 80')],
    ['coffee', t('وين أقرب قهوة؟', 'Nearest coffee')],
    ['gift', t('بدي هدية بأقل من 100 شيكل', 'A gift under 100')],
  ];
  return (
    <div data-visitor-home>
      <section className="vw hero">
        <div className="hero-place">
          <span>
            <Icon k="map" s={18} />
            {mallName}
          </span>
          <a href="#v-map">
            {here ? n(floor(here.floorId)?.name) + ' · ' + n(here.name) : t('حدد مكانك', 'Set your location')}
          </a>
        </div>
        <h1>{t('شو بدك اليوم؟', 'What do you need?')}</h1>
        <div className="m">
          <TourCover floor={floor(here?.floorId ?? '')?.level ?? 2} open={open} />
        </div>
        <Question />
        <div className="sugg">
          {suggestions.map(([art, question]) => (
            <button type="button" key={art} onClick={() => askAgent(question)}>
              <Art k={art} w={40} />
              <span>{question}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="sec wine on-wine">
        <div className="vw">
          <div className="row between">
            <h2>{t('عروض اليوم', "Today's offers")}</h2>
            <a className="btn sm" href="#v-catalog">
              {t('كل العروض', 'All offers')}
            </a>
          </div>
          {!page ? (
            <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>
          ) : offers.length ? (
            <div className="rail today-rail" ref={rail}>
              {offers.map((i) => (
                <a
                  className="tile-link"
                  key={i.id}
                  href={i.data.claimable ? '#v-coupons/' + i.id : '#v-catalog/' + i.storeId}
                >
                  <ItemTile item={i} zone={page.timezone} asOf={page.asOf} />
                </a>
              ))}
            </div>
          ) : (
            <div className="empty">
              <h2>{t('لا عروض الآن', 'No offers right now')}</h2>
              <p>{t('العروض الجديدة تظهر هنا فور نشرها.', 'New offers appear here once published.')}</p>
            </div>
          )}
        </div>
      </section>
      {!!mall?.categories.length && (
        <section className="sec paper">
          <div className="vw">
            <h2 className="v-gap">{t('شو بتدوّر عليه؟', 'What are you looking for?')}</h2>
            <div className="tiles v-cats">
              {mall.categories.map((c) => (
                <a key={c.id} href={'#v-stores?category=' + c.id}>
                  <Art k={drawing(c.name)} w="100%" />
                  <h3>{n(c.name)}</h3>
                </a>
              ))}
            </div>
          </div>
        </section>
      )}
      {(favorites.length > 0 || !!mall?.directory.length) && (
        <section className="sec paper v-tight">
          <div className="vw cols">
            {favorites.length > 0 && (
              <div>
                <h2 className="v-gap">{t('محلاتك المفضلة', 'Your favorite stores')}</h2>
                <div className="lines geo-list">
                  {favorites.slice(0, 5).map((f) => (
                    <StoreRow
                      key={f.id}
                      store={f}
                      floor={n(f.floorName)}
                      heart={model.button(f.id, f.name)}
                    />
                  ))}
                </div>
              </div>
            )}
            {!!mall?.directory.length && (
              <div>
                <div className="row between v-gap">
                  <h2>{t('محلات المول', 'Stores')}</h2>
                  <a className="btn sm" href="#v-stores">
                    {t('كل المحلات', 'All stores')} ({mall.total})
                  </a>
                </div>
                <div className="lines geo-list">
                  {mall.directory.slice(0, 5).map((s) => (
                    <StoreRow key={s.id} store={s} floor={n(floor(s.floorId)?.name)} tone={s.categoryId} />
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
      <section className="sec wine on-wine">
        <div className="vw">
          <div className="row between">
            <h2>{t('وين ألاقي؟', 'Where can I find?')}</h2>
            <span className="row">
              <a className="btn sm" href="#v-visit">
                {t('خطة زيارتي', 'My visit')}
              </a>
              <a className="btn sm" href="#v-support">
                {t('الدعم', 'Support')}
              </a>
            </span>
          </div>
          <div className="picks">
            {places.map((p) => (
              <a key={p.id} className="btn sm" href={'#v-map?floor=' + p.floorId + '&place=' + p.id}>
                {n(p.name)}
                {t('، ', ', ')}
                {n(floor(p.floorId)?.name)}
              </a>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
