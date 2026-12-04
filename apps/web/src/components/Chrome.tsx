import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Moon, Pulse, SignOut, Sun, Ticket, UserCircle, UsersThree } from "@phosphor-icons/react";

/* Shell chrome: flat sidebar rail with a sliding active marker, and a solid bottom dock on phones. */

const NAV = [
  { to: "/", label: "Tickets", icon: Ticket, end: true },
  { to: "/activity", label: "Activity", icon: Pulse },
  { to: "/workload", label: "Workload", icon: UsersThree },
] as const;

const THEME_KEY = "ticketing.theme";

function useIndicator(axis: "x" | "y") {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const place = () => {
      const a = nav.querySelector<HTMLElement>("a.active");
      if (!a) return void delete nav.dataset.has;
      nav.style.setProperty("--ind-pos", `${axis === "y" ? a.offsetTop : a.offsetLeft}px`);
      nav.style.setProperty("--ind-size", `${axis === "y" ? a.offsetHeight : a.offsetWidth}px`);
      nav.dataset.has = "1";
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [pathname, axis]);
  return ref;
}

const navClass = (to: string, isActive: boolean, pathname: string) =>
  isActive || (to === "/" && pathname.startsWith("/t/")) ? "active" : "";

export function SideNav() {
  const ref = useIndicator("y");
  const { pathname } = useLocation();
  return (
    <nav className="side-nav" aria-label="Main" ref={ref}>
      {NAV.map(({ to, label, icon: Icon, ...rest }) => (
        <NavLink key={to} to={to} end={"end" in rest} className={({ isActive }) => navClass(to, isActive, pathname)}>
          <Icon size={18} weight="regular" aria-hidden />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

/** Phones: a frosted pill docked to the bottom edge, thumb height. */
export function Dock() {
  const ref = useIndicator("x");
  const { pathname } = useLocation();
  return (
    <nav className="dock" aria-label="Primary" ref={ref}>
      {NAV.map(({ to, label, icon: Icon, ...rest }) => (
        <NavLink key={to} to={to} end={"end" in rest} className={({ isActive }) => navClass(to, isActive, pathname)}>
          <Icon size={22} weight="regular" aria-hidden />
          <span>{label}</span>
        </NavLink>
      ))}
      <NavLink to="/profile" className={({ isActive }) => (isActive ? "active" : "")}>
        <UserCircle size={22} weight="regular" aria-hidden />
        <span>Profile</span>
      </NavLink>
    </nav>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">(() => (document.documentElement.dataset.theme === "light" ? "light" : "dark"));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  function flip() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* private mode: the choice lasts for this session */
    }
  }
  return (
    <button className="btn-ghost side-btn" onClick={flip} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
      {theme === "dark" ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
      {theme === "dark" ? "Light theme" : "Dark theme"}
    </button>
  );
}

export function SignOutButton({ onClick, className, children }: { onClick: () => void; className?: string; children?: ReactNode }) {
  return (
    <button className={className ?? "btn-ghost side-btn"} onClick={onClick} aria-label="Sign out">
      <SignOut size={18} aria-hidden />
      {children}
    </button>
  );
}

