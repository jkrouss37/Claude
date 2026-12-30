import type { ReactNode } from "react";

/** The skewed two-color name. The only logo in the app. */
export const Wordmark = () => <span className="wordmark" aria-label="Buddy Bets" role="img">BUDDY<i>BETS</i></span>;

/** Original helmet drawing from the design reference. Decorative only. */
export function Helmet({ away }: { away?: boolean }) {
  const shell = away ? "#141e29" : "#faf8ef";
  const stripe = away ? "#ff693b" : "#1340c1";
  const mask = away ? "#fff" : "#111c2c";
  return (
    <svg aria-hidden="true" className={away ? "helmet away" : "helmet"} viewBox="0 0 200 170">
      <path d="M22 122C-14 31 65 -10 124 14Q162 27 168 74L127 82L115 108L126 135L81 155Z" fill={shell} stroke="#141c28" strokeWidth={4} />
      <path fill={stripe} d="M83 10Q134 17 148 76L161 74Q147 20 99 10Z" />
      <path fill="#788492" opacity={0.28} d="M14 68Q30 122 115 110L125 134L80 152L24 121Z" />
      <path d="M125 84L165 76L159 101L122 109Z" fill="#0c1726" />
      <path d="M96 107L183 101L190 133L174 156L103 127M149 104L157 149M182 115L117 119" stroke={mask} fill="none" strokeWidth={5} strokeLinejoin="round" />
      <circle cx={96} cy={108} r={10} fill={shell} stroke={stripe} strokeWidth={5} />
      <path fill={stripe} d="M36 86L59 43H76L53 86ZM61 86L84 43H101L78 86Z" />
    </svg>
  );
}

export interface Corner { owner: string; name: string; /** A select laid over the name, or null when the corner is empty. */ picker: ReactNode; onAdd: () => void; add: string }

function Team({ k, c }: { k: "a" | "b"; c: Corner }) {
  const cls = `team ${k}${c.name.length > 14 ? " long" : ""}`;
  if (!c.picker) return <div className={cls}><button type="button" className="fill" onClick={c.onAdd}>{c.add}</button></div>;
  return <label className={cls}><small>{k === "a" ? <>A <i>/</i> {c.owner}</> : <>{c.owner} <i>/</i> B</>}</small><span className="nm">{c.name}</span><span className="sr">, change roster</span>{c.picker}</label>;
}

/** The rivalry art: one per app, on the board. */
export function Hero({ a, b }: { a: Corner; b: Corner }) {
  return <section className="hero" aria-label="Your matchup"><Team k="a" c={a} /><Team k="b" c={b} /><Helmet /><Helmet away /><span className="vs" aria-hidden="true">VS</span></section>;
}
/** The same split, one line tall, once the art has scrolled away. */
export const MiniHero = ({ a, b }: { a: string; b: string }) => <div className="mini-hero" aria-hidden="true"><b>{a}</b><i>VS</i><b>{b}</b></div>;

/** The linked chain from the Buddies design. */
export const Chain = () => <svg className="chain" viewBox="0 0 100 84" aria-hidden="true"><g fill="none" stroke="currentColor" strokeWidth={9} transform="rotate(-36 50 42)"><rect x={5} y={25} width={54} height={34} rx={17} /><rect x={41} y={25} width={54} height={34} rx={17} /></g></svg>;
