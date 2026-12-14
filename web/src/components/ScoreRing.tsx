import { scoreTone } from '../format';

const TONE_COLOR = { good: 'var(--good)', mid: 'var(--mid)', poor: 'var(--poor)', na: 'var(--text-3)' } as const;

/** Circular score indicator. The number is also exposed as text for assistive technology. */
export function ScoreRing({ score, size = 52, label }: { score: number | null; size?: number; label: string }) {
  const stroke = size > 60 ? 6 : 5;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const fraction = score === null ? 0 : Math.max(0, Math.min(100, score)) / 100;
  const tone = scoreTone(score);
  return (
    <svg className={`ring${size > 60 ? ' lg' : ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: ${score === null ? 'no score' : `${score} out of 100`}`}>
      <circle className="track" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={TONE_COLOR[tone]}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${circumference * fraction} ${circumference}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle">
        {score ?? '—'}
      </text>
    </svg>
  );
}
