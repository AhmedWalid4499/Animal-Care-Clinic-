// Body tab (change request, 20 Nov 2026): the whole animal from the side — dog, cat, hamster, turtle or bird — with
// every part hoverable and clickable like the Dental and Vision tabs. The animal is a photograph (lib/body.ts), its coat
// recoloured to the pet's "Colour" text. Parts with findings are tinted and labelled on the photograph.
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { lastWeight, type PetRow } from '../db/repo';
import { ageParts } from '../lib/dates';
import {
  BODY_EXCLUSIVE, BODY_MODELS, BODY_SHADES, bodyConditions, bodyPartName, bodyParts, coatColour, resolvePart, splitPart,
  type BodyAnimal, type BodySide, type Shape,
} from '../lib/body';
import { FindingsList, HoverCard, Inspector, useChart, useHover, type PartInfo } from './ChartKit';
import { CoatFilter } from './CoatFilter';
import { Badge, Icon } from './ui';

export function BodyTab({ pet }: { pet: PetRow }) {
  const { t, fmt, locale } = useApp();
  const nav = useNavigate();
  const a = pet.species as BodyAnimal;
  const m = BODY_MODELS[a];
  const uid = useId().replace(/:/g, '');
  const [side, setSide] = useState<BodySide>('R');
  const state = useChart(pet.id, 'BODY');
  const hover = useHover();
  const weight = useQuery(() => lastWeight(pet.id), [pet.id]);
  const coat = useMemo(() => coatColour(a, pet.color), [a, pet.color]);
  const age = pet.date_of_birth ? ageParts(pet.date_of_birth) : null;
  const sel = state.selected;

  // ---- names and descriptions (species-specific text first, then the general one)
  const tx = (key: string, fallback: string) => {
    const s = t(key);
    return s === key ? t(fallback) : s;
  };
  const nameOf = (part: string) => bodyPartName(t, a, part);
  const condLabel = (_p: string, c: string) => t(`bodyCond.${c}`);
  const info = (part: string | null): PartInfo | null => {
    if (!part) return null;
    if (part === 'NOTES') return { title: t('body.general'), about: t('body.generalHint') };
    const { base, side: s } = splitPart(part);
    const facts: [string, ReactNode][] = [];
    if (s) facts.push([t('body.sideLabel'), t(s === 'R' ? 'body.petRight' : 'body.petLeft')]);
    if (m.listOnly.includes(base)) facts.push([t('body.where'), t('body.wholeBody')]);
    return {
      title: nameOf(part) ?? part,
      subtitle: t(`species.${a}`),
      facts,
      about: tx(`body.about.${a}_${base}`, `body.about.${base}`),
    };
  };
  const sevLabel = (n: number) => t(`charts.sev${n}`);

  const partProps = (id: string, label: string) => ({
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    className: `part ${sel === id ? 'sel' : ''}`,
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); state.select(id); },
    onKeyDown: (e: React.KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), state.select(id)),
    ...hover.bind(id),
  });

  const shown = m.shapes.map((s) => ({ ...s, id: resolvePart(s.part, side) }));
  const renderShape = (s: Shape & { id: string }, i: number) => {
    const look = state.look(s.id);
    const on = sel === s.id;
    const hov = hover.hover?.part === s.id;
    const found = look.conditions.some((c) => c !== 'NORMAL');
    return (
      <g key={i} {...partProps(s.id, nameOf(s.id) ?? s.id)}>
        <path d={s.d} fill="transparent" />
        <g mask={`url(#${uid}-animal)`} pointerEvents="none">
          {look.shade && BODY_SHADES[look.shade] && <path d={s.d} fill={BODY_SHADES[look.shade]} opacity={0.5} filter={`url(#${uid}-soft)`} />}
          {found && !on && <path d={s.d} fill="#f0a020" opacity={0.34} />}
          {(on || hov) && <path d={s.d} fill="#2fa9ad" fillOpacity={on ? 0.42 : 0.28} stroke="#fff" strokeWidth={on ? 3 : 2} strokeOpacity={0.9} />}
        </g>
      </g>
    );
  };
  // One label per part with findings, at the part's middle. Outside the mirrored drawing, so words are never reversed.
  const tags = shown.flatMap((s, i) => {
    const c = state.look(s.id).conditions.filter((x) => x !== 'NORMAL');
    if (!c.length || shown.findIndex((x) => x.id === s.id) !== i) return [];
    const x = side === 'R' ? m.w - s.at[0] : s.at[0];
    return [{ id: s.id, x: (x / m.w) * 100, y: (s.at[1] / m.h) * 100, text: `${t(`bodyCond.${c[0]}`)}${c.length > 1 ? ` +${c.length - 1}` : ''}` }];
  });
  // A part on the far side of the animal turns it round.
  const pick = (part: string) => {
    const s = splitPart(part).side;
    if (s && s !== side && !shown.some((x) => x.id === part)) setSide(s);
    state.select(part);
  };

  const hoverInfo = hover.hover ? info(hover.hover.part) : null;
  const parts = bodyParts(a);
  const opts = (part: string | null) => (part ? bodyConditions(a, part) : []).map((k) => ({ key: k, label: t(`bodyCond.${k}`) }));
  const linkTab = (a === 'DOG' || a === 'CAT') && sel ? (splitPart(sel).base === 'EYES' ? 'vision' : splitPart(sel).base === 'MOUTH' ? 'dental' : null) : null;
  const mirror = side === 'R' ? `translate(${m.w} 0) scale(-1 1)` : undefined;

  return (
    <div className="clin-chart">
      <div className="row clin-head">
        <p className="note" style={{ margin: 0, flex: 1, minWidth: 220 }}>
          {age && <b>{t('dental.age', { age: t('pets.ageValue', { y: age.years, m: age.months }) })}, </b>}
          {weight && <>{t('pets.lastWeight')}: {fmt.num(weight.weight_kg, 2)} {t('common.kg')}, </>}
          {pet.color ? t('body.colour', { c: pet.color }) : t('body.colourNotSet')}
        </p>
        <div className="field">
          <span>{t('body.view')}</span>
          <div className="seg">
            {(['R', 'L'] as BodySide[]).map((s) => (
              <button key={s} type="button" className={side === s ? 'on' : ''} onClick={() => setSide(s)}>{t(s === 'R' ? 'body.rightSide' : 'body.leftSide')}</button>
            ))}
          </div>
        </div>
      </div>
      <p className="faint small">{t(state.canEdit ? 'charts.hoverHint' : 'charts.hoverHintRO')}</p>

      <div className="clin-grid">
        <div>
          <div className="clin-stage" ref={hover.wrap} onPointerLeave={hover.clear}>
            <svg viewBox={`0 0 ${m.w} ${m.h}`} style={{ direction: 'ltr' }} className="body-svg" role="img" aria-label={t('petRecord.body')}>
              <defs>
                <mask id={`${uid}-animal`} style={{ maskType: 'alpha' }}><image href={m.img} width={m.w} height={m.h} /></mask>
                <filter id={`${uid}-soft`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5" /></filter>
                <radialGradient id={`${uid}-floor`}>
                  {[0.3, 0.27, 0.2, 0.13, 0.07, 0.03, 0.01, 0].map((o, i) => <stop key={i} offset={i / 7} stopColor="#0c2224" stopOpacity={o} />)}
                </radialGradient>
                {coat && <CoatFilter id={`${uid}-coat`} coat={coat} mean={m.mean} />}
                {coat && (
                  <mask id={`${uid}-keep`}>
                    <g fill="#fff" filter={`url(#${uid}-edge)`}>{m.shapes.filter((s) => m.keep.includes(s.part)).map((s, i) => <path key={i} d={s.d} />)}</g>
                  </mask>
                )}
                <filter id={`${uid}-edge`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3" /></filter>
              </defs>
              <g transform={mirror}>
                <ellipse cx={m.w / 2} cy={m.h - 48} rx={m.w * 0.44} ry={30} fill={`url(#${uid}-floor)`} />
                <image href={m.img} width={m.w} height={m.h} filter={coat ? `url(#${uid}-coat)` : undefined} />
                {coat && <image href={m.img} width={m.w} height={m.h} mask={`url(#${uid}-keep)`} />}
                {shown.map(renderShape)}
              </g>
            </svg>
            <span className="body-side">{t(side === 'R' ? 'body.petRight' : 'body.petLeft')}</span>
            {tags.map((g) => <span key={g.id} className={`body-tag ${sel === g.id ? 'on' : ''}`} style={{ left: `${g.x}%`, top: `${g.y}%` }}>{g.text}</span>)}
            {hover.hover && hoverInfo && (
              <HoverCard
                x={hover.hover.x} y={hover.hover.y} width={hover.wrap.current?.clientWidth ?? 600} info={hoverInfo} look={state.look(hover.hover.part)}
                labelOf={(c) => t(`bodyCond.${c}`)} sevLabel={sevLabel} hint={t(state.canEdit ? 'charts.clickEdit' : 'charts.clickView')}
              />
            )}
          </div>
          <ul className="body-parts">
            {parts.map((p) => {
              const l = state.look(p);
              return (
                <li key={p}>
                  <button type="button" className={sel === p ? 'on' : ''} onClick={() => pick(p)} {...hover.bind(p)}>
                    <span>{nameOf(p)}</span>
                    {l.conditions.length ? <Badge kind="warn">{l.conditions.map((c) => t(`bodyCond.${c}`)).join(', ')}</Badge> : l.notes || l.shade ? <span className="faint"><Icon name="edit" /></span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="insp-col">
          <Inspector
            key={sel ?? ''}
            state={state}
            info={info(sel)}
            notesOnly={sel === 'NOTES'}
            options={opts(sel)}
            exclusive={BODY_EXCLUSIVE}
            normalKey="NORMAL"
            shades={sel && !m.listOnly.includes(sel) ? BODY_SHADES : undefined}
            shadeLabel={(k) => t(`bodyShade.${k}`)}
            naturalHex={coat ?? undefined}
            empty={t('body.pick')}
          />
          {linkTab && (
            <button type="button" className="btn sm" onClick={() => nav(`/pets/${pet.id}?tab=${linkTab}`)}>
              {t(linkTab === 'vision' ? 'body.openVision' : 'body.openDental')}
            </button>
          )}
          <button type="button" className={`btn ghost sm ${sel === 'NOTES' ? 'on' : ''}`} onClick={() => state.select('NOTES')}>
            <Icon name="edit" /> {t('body.general')}
          </button>
        </div>
      </div>
      <FindingsList state={state} nameOf={nameOf} labelOf={condLabel} empty={t('body.noFindings')} />
      <p className="faint small" lang={locale}>{t('body.legend')}</p>
    </div>
  );
}
