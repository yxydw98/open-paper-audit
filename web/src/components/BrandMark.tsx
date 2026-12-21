interface Props {
  size?: number;
}

export function BrandMark({ size = 34 }: Props) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      style={{ display: "block" }}
    >
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#1c1917" />
      <rect x="5.5" y="5.5" width="53" height="53" rx="10.5" fill="none" stroke="#e3ded4" strokeOpacity="0.18" strokeWidth="1" />
      <path d="M 8 32 H 10.5 M 53.5 32 H 56" stroke="#e3ded4" strokeOpacity="0.45" strokeWidth="1.5" strokeLinecap="butt" />
      <path d="M 40.13 13.73 A 20 20 0 0 1 40.13 50.27" fill="none" stroke="#f6f4ef" strokeWidth="4.2" strokeLinecap="butt" />
      <path d="M 23.87 50.27 A 20 20 0 0 1 23.87 13.73" fill="none" stroke="#f6f4ef" strokeWidth="4.2" strokeLinecap="butt" />
      <path d="M 23 43.5 L 32 19 L 41 43.5" fill="none" stroke="#f6f4ef" strokeWidth="4.2" strokeLinejoin="miter" strokeMiterlimit="3" strokeLinecap="butt" />
      <rect x="28.75" y="37" width="6.5" height="6.5" rx="1" fill="#e11d48" />
    </svg>
  );
}
