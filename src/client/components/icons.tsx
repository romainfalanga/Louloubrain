/** Icônes et petits décors dessinés pour le site. Aucun visuel de Louloutic n'est repris ici. */
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function HeartIcon({ filled, ...props }: IconProps & { filled?: boolean }) {
  return (
    <Svg {...props} fill={filled ? "currentColor" : "none"}>
      <path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2Z" />
    </Svg>
  );
}

/** Une branche qui part d'un texte : l'icône du rebond. */
export function BranchIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="6" cy="5.5" r="2.2" />
      <circle cx="6" cy="18.5" r="2.2" />
      <circle cx="18" cy="12" r="2.2" />
      <path d="M6 7.7v8.6M6 12h4.5c2.5 0 3.3-.1 5.3 0" />
    </Svg>
  );
}

export function TreeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="9" y="2.5" width="6" height="5" rx="1.6" />
      <rect x="2.5" y="16.5" width="6" height="5" rx="1.6" />
      <rect x="15.5" y="16.5" width="6" height="5" rx="1.6" />
      <path d="M12 7.5v4.5M5.5 16.5V14a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v2.5" />
    </Svg>
  );
}

export function PenIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 20l1-4.5L16.2 4.3a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L8.5 19 4 20Z" />
      <path d="M14.5 6l3.5 3.5" />
    </Svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 7h15M9.5 7V4.8a.8.8 0 0 1 .8-.8h3.4a.8.8 0 0 1 .8.8V7M6.5 7l.8 11.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8L17.5 7" />
    </Svg>
  );
}

export function FlagIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.5 21V4M5.5 5h10.2a.8.8 0 0 1 .6 1.3L14.5 9l1.8 2.7a.8.8 0 0 1-.6 1.3H5.5" />
    </Svg>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 3.5l17 17M10 6.2A8.6 8.6 0 0 1 12 6c5 0 8.5 6 8.5 6a14 14 0 0 1-2.6 3.3M14 14.2A3 3 0 0 1 9.8 10M6.3 8.2A14 14 0 0 0 3.5 12s3.5 6 8.5 6c.9 0 1.700-.2 2.500-.4" />
    </Svg>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 12s3.500-6 8.500-6 8.500 6 8.500 6-3.500 6-8.500 6-8.500-6-8.500-6Z" />
      <circle cx="12" cy="12" r="2.6" />
    </Svg>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <Svg {...props} fill="currentColor" stroke="none">
      <circle cx="5.5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="18.5" cy="12" r="1.8" />
    </Svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 12.5l4.500 4.500L19 7.500" />
    </Svg>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M19 12H5.500M11 6l-6 6 6 6" />
    </Svg>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 12h13.500M13 6l6 6-6 6" />
    </Svg>
  );
}

export function BellIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.500 16.500V11a5.500 5.500 0 0 1 11 0v5.500l1.500 2h-14l1.500-2ZM10 20.500a2.200 2.200 0 0 0 4 0" />
    </Svg>
  );
}

export function UsersIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="9" cy="8.500" r="3.200" />
      <path d="M3 19.500c.4-3.200 2.800-5 6-5s5.600 1.800 6 5M16 5.600a3.200 3.200 0 0 1 0 5.800M18 14.800c1.700.7 2.700 2.300 3 4.700" />
    </Svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function MinusIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 12h14" />
    </Svg>
  );
}

export function TargetIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 9V5.500A1.500 1.500 0 0 1 5.500 4H9M15 4h3.500A1.500 1.500 0 0 1 20 5.500V9M20 15v3.500a1.500 1.500 0 0 1-1.500 1.500H15M9 20H5.500A1.500 1.500 0 0 1 4 18.500V15" />
    </Svg>
  );
}

export function StarIcon({ filled, ...props }: IconProps & { filled?: boolean }) {
  return (
    <Svg {...props} fill={filled ? "currentColor" : "none"}>
      <path d="M12 3.500l2.600 5.300 5.900.9-4.300 4.100 1 5.800L12 16.900l-5.200 2.700 1-5.800-4.300-4.100 5.900-.9L12 3.500Z" />
    </Svg>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="5" y="10.500" width="14" height="10" rx="2.500" />
      <path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500" />
    </Svg>
  );
}

export function DownloadIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 4v11M7.500 11l4.500 4.500 4.500-4.500M5 19.500h14" />
    </Svg>
  );
}

/** La présentation du sujet : un « i » dans un rond. */
export function InfoIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.500M12 7.600v.1" />
    </Svg>
  );
}

/** Agrandir l'arbre à tout l'écran. */
export function ExpandIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M14 4h6v6M20 4l-6.500 6.500M10 20H4v-6M4 20l6.500-6.500" />
    </Svg>
  );
}

export function QuoteIcon(props: IconProps) {
  return (
    <Svg {...props} fill="currentColor" stroke="none">
      <path d="M5 17.500c2.600-.6 4-2.300 4-5V7H3.500v5.500H6c0 1.500-.600 2.500-2 3l1 2ZM15.500 17.500c2.600-.6 4-2.300 4-5V7H14v5.500h2.500c0 1.500-.600 2.500-2 3l1 2Z" />
    </Svg>
  );
}

/* ---- Décors ---- */

/** Nœud rose, clin d'œil aux 🎀 qui entourent les titres du Linktree. */
export function Bow({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={(size * 22) / 32}
      viewBox="0 0 32 22"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M15 11C11 4 4.500 1.500 2.500 3.500 0.500 5.500 1 14 3.500 16.500 6 18.500 12 15 15 11Z" fill="#f897ba" />
      <path d="M17 11C21 4 27.500 1.500 29.500 3.500 31.500 5.500 31 14 28.500 16.500 26 18.500 20 15 17 11Z" fill="#f897ba" />
      <path d="M14.500 12.500 10.500 20.500 13.500 19.500 15 21 16.500 13Z" fill="#f17aa6" />
      <path d="M17.500 12.500 21.500 20.500 18.500 19.500 17 21 15.500 13Z" fill="#f17aa6" />
      <path d="M5 6.500c2.500.500 5 2 7 4M27 6.500c-2.500.500-5 2-7 4" stroke="#fff" strokeWidth="1.300" strokeLinecap="round" fill="none" opacity="0.700" />
      <rect x="12.500" y="7.500" width="7" height="7.500" rx="3.200" fill="#c2306a" />
    </svg>
  );
}

export function Cloud({ className, width = 140 }: { className?: string; width?: number }) {
  return (
    <svg
      className={className}
      width={width}
      height={(width * 60) / 140}
      viewBox="0 0 140 60"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M24 56C10 56 2 48 2 39c0-9 7-16 16-16 1 0 2 0 3 .300C24 12 34 4 46 4c11 0 20 6 24 15 3-2 7-3 11-3 11 0 20 8 21 18h2c9 0 16 5 16 12s-7 10-16 10H24Z"
        fill="#fff"
      />
    </svg>
  );
}

export function Sparkle({ className, size = 18 }: { className?: string; size?: number }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 1.500c.700 5.500 3 8.200 9.500 9.500-6.500 1.300-8.800 4-9.500 11.500C11.300 15 9 12.300 2.500 11 9 9.700 11.300 7 12 1.500Z" fill="currentColor" />
    </svg>
  );
}

/** Symbole du site : un nuage qui porte un petit nœud. */
export function LogoMark({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <circle cx="24" cy="24" r="23" fill="#fff" />
      <path
        d="M14 34.500c-4.500 0-8-3-8-7.200 0-3.800 2.900-6.800 6.600-7.200C13.600 15 17.800 11.500 23 11.500c4.400 0 8.200 2.600 9.800 6.400 5 .300 9.200 3.900 9.200 8.800 0 4.600-3.800 7.800-8.500 7.800H14Z"
        fill="#ffc7da"
      />
      <path d="M23.200 22.500c-2.600-4.200-6.400-5.600-7.600-4.400-1.200 1.200-.9 6.200.600 7.600 1.500 1.300 5.100-.800 7-3.200Z" fill="#c2306a" />
      <path d="M24.800 22.500c2.600-4.200 6.400-5.600 7.600-4.400 1.200 1.200.9 6.200-.600 7.600-1.500 1.300-5.100-.800-7-3.200Z" fill="#c2306a" />
      <path d="M23 23.500l-2.300 5.500 2-.600.900 1.200.900-5.300ZM25 23.500l2.300 5.500-2-.600-.900 1.200-.900-5.300Z" fill="#a3225a" />
      <rect x="21.800" y="20.300" width="4.400" height="4.800" rx="2" fill="#7f1a46" />
    </svg>
  );
}
