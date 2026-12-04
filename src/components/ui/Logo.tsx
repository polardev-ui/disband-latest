import Image from "next/image";

interface LogoProps {
  size?: number;
  className?: string;
  alt?: string;
  priority?: boolean;

  adaptive?: boolean;
}

export function Logo({
  size = 32,
  className = "",
  alt = "Disband",
  priority = false,
  adaptive = false,
}: LogoProps) {
  return (
    <Image
      src="/logo.png"
      alt={alt}
      width={size}
      height={size}
      className={`${adaptive ? "logo-adaptive " : ""}${className}`}
      priority={priority}
    />
  );
}

/**
 * Disband's mark in the current text colour. Drawn inline rather than masked
 * from a picture: the production build dropped the mask rule, which left solid
 * squares.
 */
export function DisbandMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 100 100" fill="currentColor" className={className}>
      <path d="M19.8 52.4L19.5 52.5L18.9 53.3L15 60.4L5.6 76.4L5.5 76.9L5.7 77L25.3 77L30 77L30.2 77L30.2 76.7L21.7 61.9L20.6 59.7L19.9 57.8L19.6 55.5ZM80.3 52.3L80.2 52.8L80.5 54.8L80.1 57.8L79.5 59.7L78.3 61.9L70.2 75.8L69.8 76.7L69.8 76.9L70.1 77L75.4 77L94.2 77L94.4 77L94.5 76.8L94.4 76.4L84 58.6L81.1 53.4ZM29.2 35.7L28.8 36.3L25.7 41.8L24.9 43.6L24.2 45.8L23.8 47.7L23.7 50.6L23.8 52.5L24.2 54.3L24.9 56.5L26.3 59.3L46.8 94.6L49.8 100L50.1 100L50.6 99.4L54.6 92.2L55.9 90.1L59.8 83.1L73.7 59.3L75.1 56.5L75.9 54.3L76.3 52.3L76.3 48.7L76.2 47.5L75.9 45.7L75.2 43.5L74.4 41.8L70.9 35.9L70.6 35.7L70.8 37.4L70.7 39.7L70 42.5L69.2 44.2L62.7 55.3L51.4 75.1L50.3 76.8L49.9 76.9L49.6 76.7L48.2 74.4L36.6 53.9L30.8 44.2L30.1 42.7L29.5 40.3L29.3 39.2L29.4 35.8ZM50 0L49.9 0L49.5 0.4L45.5 7.7L36.1 23.8L34.7 26.5L33.7 29.6L33.3 32.2L33.3 33.8L33.7 36.8L34.4 39.2L35.5 41.7L38.3 46.6L38.9 47.7L39.2 48L39.3 47.8L39.1 46.9L39 45.9L39 43.9L39.2 42.5L39.9 40.3L41.2 37.7L46.1 29.4L49.4 23.5L49.9 23L50.1 23L50.4 23.3L51.4 24.9L59.1 38.2L60.2 40.4L60.8 42.4L61 43.5L61 45.8L60.9 47.7L61.2 47.5L61.7 46.6L64.5 41.6L65.7 39.1L66.4 36.7L66.7 34.1L66.7 32.4L66.4 29.7L65.4 26.5L63.2 22.5L55.4 9.1L50.6 0.6Z" />
    </svg>
  );
}
