// Trick2-Logo als Vektor. Transparent, Farbe folgt "currentColor":
// auf hellem Grund Marineblau, auf dunklem Grund Weiss.
export const LOGO_PATH = 'M17.4 40.2 0.3 51.4 0.3 70.9 2.4 74.2 17.7 83.7 17.9 40.5ZM44.3 0.0 41.0 0.5 2.7 24.5 0.5 26.6 0.0 28.5 0.5 40.2 43.5 12.5 53.8 19.0 28.8 35.3 27.4 37.5 27.7 90.2 29.6 92.7 41.8 100.0 45.9 99.2 83.2 75.3 85.3 73.4 86.4 70.4 86.4 60.6 85.9 60.3 38.9 90.8 37.2 90.8 37.2 65.8 38.3 63.0 39.7 61.7 69.0 42.7 72.6 42.1 74.2 43.5 74.7 47.0 72.0 50.5 50.5 64.1 47.3 66.8 46.2 69.6 46.5 78.3 82.6 55.4 85.3 52.4 86.4 49.2 86.1 29.1 83.4 25.5 79.1 24.5 76.1 25.5 38.0 50.3 37.5 50.0 37.2 44.0 38.0 42.4 72.0 20.7 72.8 19.3 72.0 17.4Z';

export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size * 0.864} height={size} viewBox="0 0 86.4 100" role="img" aria-label="Trick2">
      <path d={LOGO_PATH} fill="currentColor" />
    </svg>
  );
}

export function Brand({ size = 30 }: { size?: number }) {
  return (
    <span className="brand">
      <LogoMark size={size} />
      <span>Trick2</span>
    </span>
  );
}
