/** Briques d'interface réutilisées par toutes les pages. */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
  type TextareaHTMLAttributes,
} from "react";
import type { Role, UserDTO } from "../../shared/types";
import { count, hueOf, initialOf, typo } from "../lib/format";
import { Link } from "../lib/router";
import { CloseIcon, MoreIcon } from "./icons";

/* ---- Boutons ---- */

type Variant = "primary" | "secondary" | "soft" | "ghost" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  small?: boolean;
  busy?: boolean;
  icon?: ReactNode;
}

export function Button({ variant = "secondary", small, busy, icon, children, className, disabled, ...rest }: ButtonProps) {
  const classes = ["btn", `btn-${variant}`, small ? "btn-small" : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <button type="button" className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <span className="spinner spinner-inline" aria-hidden="true" /> : icon}
      <span>{children}</span>
    </button>
  );
}

export function LinkButton({
  href,
  variant = "secondary",
  small,
  icon,
  children,
  external,
  className,
}: {
  href: string;
  variant?: Variant;
  small?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  external?: boolean;
  className?: string;
}) {
  const classes = ["btn", `btn-${variant}`, small ? "btn-small" : "", className ?? ""].filter(Boolean).join(" ");
  const content = (
    <>
      {icon}
      <span>{children}</span>
    </>
  );
  return external ? (
    <a className={classes} href={href} target="_blank" rel="noopener noreferrer">
      {content}
    </a>
  ) : (
    <Link className={classes} href={href}>
      {content}
    </Link>
  );
}

export function IconButton({
  label,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className={`icon-btn ${className ?? ""}`} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

/* ---- Champs de formulaire ---- */

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  ref?: Ref<HTMLInputElement>;
  label: string;
  hint?: ReactNode;
  error?: string | null;
}

export function Field({ label, hint, error, id, ...rest }: FieldProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const describedBy = [hint ? `${fieldId}-hint` : "", error ? `${fieldId}-error` : ""].filter(Boolean).join(" ");
  return (
    <div className="field">
      <label htmlFor={fieldId}>{label}</label>
      <input
        id={fieldId}
        className="input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        {...rest}
      />
      {hint && !error && (
        <p className="field-hint" id={`${fieldId}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field-error" id={`${fieldId}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Champ de mot de passe, avec un bouton pour vérifier ce qu'on a tapé. */
export function PasswordField({ label, hint, error, id, ...rest }: Omit<FieldProps, "type">) {
  const generated = useId();
  const fieldId = id ?? generated;
  const [visible, setVisible] = useState(false);
  const describedBy = [hint ? `${fieldId}-hint` : "", error ? `${fieldId}-error` : ""].filter(Boolean).join(" ");
  return (
    <div className="field">
      <label htmlFor={fieldId}>{label}</label>
      <div className="input-wrap">
        <input
          id={fieldId}
          className="input"
          type={visible ? "text" : "password"}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          {...rest}
        />
        <button type="button" className="input-toggle" aria-pressed={visible} onClick={() => setVisible((value) => !value)}>
          {visible ? "Masquer" : "Afficher"}
        </button>
      </div>
      {hint && !error && (
        <p className="field-hint" id={`${fieldId}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field-error" id={`${fieldId}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref?: Ref<HTMLTextAreaElement>;
  label: string;
  hint?: ReactNode;
  hideLabel?: boolean;
}

export function TextArea({ label, hint, hideLabel, id, ...rest }: TextAreaProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <div className="field">
      <label htmlFor={fieldId} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </label>
      <textarea id={fieldId} className="input textarea" aria-describedby={hint ? `${fieldId}-hint` : undefined} {...rest} />
      {hint && (
        <p className="field-hint" id={`${fieldId}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}

/* ---- Messages ---- */

export function Notice({ kind = "info", children }: { kind?: "info" | "ok" | "warn" | "error"; children: ReactNode }) {
  return (
    <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : undefined}>
      {children}
    </div>
  );
}

export function Spinner({ label = "Chargement" }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}…</span>
    </div>
  );
}

interface EmptyStateProps {
  face: string;
  title: string;
  /** Le message tient lieu de page entière : son titre devient alors le titre principal. */
  page?: boolean;
  children?: ReactNode;
}

export function EmptyState({ face, title, page = false, children }: EmptyStateProps) {
  const Title = page ? "h1" : "p";
  return (
    <div className="empty">
      <p className="empty-face" aria-hidden="true">
        {face}
      </p>
      <Title className="empty-title">{typo(title)}</Title>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}

/** Bas d'une liste affichée progressivement. La suite arrive en approchant, ou en appuyant sur le bouton. */
export function ListMore({
  remaining,
  step,
  noun,
  more,
  end,
}: {
  remaining: number;
  step: number;
  noun: string;
  more: () => void;
  end: RefObject<HTMLDivElement | null>;
}) {
  if (remaining <= 0) return null;
  return (
    <div className="list-more" ref={end}>
      <Button variant="soft" onClick={more}>
        Afficher {count(Math.min(remaining, step), noun)} de plus
      </Button>
    </div>
  );
}

/* ---- Personnes ---- */

export function Avatar({ pseudo, size = 36 }: { pseudo: string | null; size?: number }) {
  const hue = hueOf(pseudo ?? "?");
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.46,
        background: pseudo ? `hsl(${hue} 85% 88%)` : "#efe3ea",
        color: pseudo ? `hsl(${hue} 55% 28%)` : "#7a4a68",
      }}
    >
      {pseudo ? initialOf(pseudo) : "·"}
    </span>
  );
}

const ROLE_LABELS: Record<Role, string | null> = { admin: "Admin", moderator: "Modo", member: null };

export function RoleBadge({ role }: { role: Role }) {
  const label = ROLE_LABELS[role];
  return label ? <span className={`role role-${role}`}>{label}</span> : null;
}

export function Author({ user, size = 36 }: { user: UserDTO | null; size?: number }) {
  return (
    <span className="author">
      <Avatar pseudo={user?.pseudo ?? null} size={size} />
      <span className="author-name">{user?.pseudo ?? "Compte supprimé"}</span>
      {user && <RoleBadge role={user.role} />}
    </span>
  );
}

export function Chip({ kind = "plain", children }: { kind?: "plain" | "ok" | "warn" | "danger" | "pink"; children: ReactNode }) {
  return <span className={`chip chip-${kind}`}>{children}</span>;
}

/* ---- Fenêtre rétro : le motif des overlays de stream de Louloutic ---- */

export function WindowCard({
  name,
  children,
  className,
  actions,
}: {
  name: string;
  children: ReactNode;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <section className={`window ${className ?? ""}`}>
      <div className="window-bar">
        <span className="window-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="window-name">{name}</span>
        {actions}
      </div>
      <div className="window-body">{children}</div>
    </section>
  );
}

/* ---- Boîte de dialogue ---- */

export function Dialog({
  name,
  title,
  onClose,
  children,
  wide,
}: {
  /** Nom affiché dans la barre de la fenêtre, à la manière d'un nom de fichier. */
  name: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  // Sur un téléphone, le clavier recouvre le bas de la page sans la redimensionner.
  // La fenêtre se cale donc sur la partie réellement visible, pour que ses boutons restent à portée.
  useEffect(() => {
    const dialog = ref.current;
    const visible = window.visualViewport;
    if (!dialog || !visible) return;
    const sync = () => {
      dialog.style.setProperty("--vvh", `${visible.height}px`);
      dialog.style.setProperty("--vvt", `${visible.offsetTop}px`);
    };
    sync();
    visible.addEventListener("resize", sync);
    visible.addEventListener("scroll", sync);
    return () => {
      visible.removeEventListener("resize", sync);
      visible.removeEventListener("scroll", sync);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? "dialog-wide" : ""}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        // Un clic sur le fond assombri ferme la fenêtre.
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="window dialog-window">
        <div className="window-bar">
          <span className="window-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="window-name">{name}</span>
          <button type="button" className="window-close" aria-label="Fermer" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="window-body dialog-body">
          <h2 id={titleId} className="dialog-title">
            {typo(title)}
          </h2>
          {children}
        </div>
      </div>
    </dialog>
  );
}

export function ConfirmDialog({
  name = "confirmation.txt",
  title,
  children,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  name?: string;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog name={name} title={title} onClose={onClose}>
      {children && <div className="dialog-text">{children}</div>}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="dialog-actions">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button
          variant={danger ? "danger" : "primary"}
          busy={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onConfirm();
              onClose();
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : "Une erreur est survenue.");
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

/* ---- Menu d'actions ---- */

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  run: () => void;
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (items.length === 0) return null;
  return (
    <div className="menu" ref={ref}>
      <IconButton label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <MoreIcon />
      </IconButton>
      {open && (
        <div className="menu-list" role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={`menu-item ${item.danger ? "menu-item-danger" : ""}`}
              onClick={() => {
                setOpen(false);
                item.run();
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---- Onglets de filtre ---- */

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="segmented-item"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
