import { useId } from "react";

interface Props {
  size?: number;
}

export function BrandMark({ size = 36 }: Props) {
  const clipId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      style={{ display: "block" }}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="32" cy="25.5" r="12.4" />
        </clipPath>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#f6f4ef" stroke="#1c1917" strokeWidth="2.2" />
      <rect x="5.5" y="5.5" width="53" height="53" rx="10.5" fill="none" stroke="#cfc8ba" strokeWidth="1" />
      <path d="M 29.1 43.2 L 34.9 43.2 L 36.1 54.4 C 36.2 56.1 34.4 57 32 57 C 29.6 57 27.8 56.1 27.9 54.4 Z" fill="#1c1917" />
      <circle cx="32" cy="53.3" r="1.3" fill="#f6f4ef" />
      <rect x="26.8" y="42.2" width="10.4" height="2.8" rx="1.2" fill="#b08952" stroke="#1c1917" strokeWidth="0.9" />
      <circle cx="32" cy="25.5" r="17.6" fill="#1c1917" />
      <circle cx="32" cy="25.5" r="14.7" fill="none" stroke="#b08952" strokeWidth="1.6" />
      <circle cx="32" cy="10.8" r="1.15" fill="#f6f4ef" />
      <circle cx="46.7" cy="25.5" r="1.15" fill="#f6f4ef" />
      <circle cx="17.3" cy="25.5" r="1.15" fill="#f6f4ef" />
      <circle cx="32" cy="25.5" r="12.4" fill="#ffffff" />
      <g clipPath={`url(#${clipId})`}>
        <polygon points="18,22 30,10 35.5,10 18,27.5" fill="#e6eef7" />
        <polygon points="18,31.5 39.5,10 42,10 18,34" fill="#edf3fa" />
      </g>
      <path d="M 22.8 25.5 Q 32 18.6 41.2 25.5 Q 32 32.4 22.8 25.5 Z" fill="#ffffff" stroke="#1c1917" strokeWidth="1.9" strokeLinejoin="round" />
      <circle cx="32" cy="25.5" r="3.9" fill="#9f1239" />
      <circle cx="32" cy="25.5" r="1.5" fill="#1c1917" />
      <circle cx="30.6" cy="24.2" r="1.1" fill="#ffffff" />
    </svg>
  );
}
