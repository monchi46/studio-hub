import { Disc3, Plus, User as UserIcon } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

interface BeatsBottomNavProps {
  onCreateProject?: () => void;
}

export function BeatsBottomNav({ onCreateProject }: BeatsBottomNavProps) {
  const location = useLocation();
  const navigate = useNavigate();

  const isLibrary = location.pathname === "/beats" || location.pathname.startsWith("/beats/");
  const isProfile = location.pathname === "/profile";

  return (
    <nav
      className="fixed bottom-0 inset-x-0 z-20 border-t border-[var(--beats-hairline)]/40 pb-[env(safe-area-inset-bottom)] backdrop-blur-[20px]"
      style={{ backgroundColor: "var(--beats-frost)" }}
    >
      <div className="mx-auto flex h-[56px] max-w-2xl items-center justify-around px-4">
        <button
          type="button"
          onClick={() => navigate("/beats")}
          className={`flex min-w-[72px] flex-col items-center gap-0.5 px-4 py-1 text-[10px] font-medium transition-colors ${
            isLibrary ? "text-[var(--beats-ink)]" : "text-[var(--beats-slate)] hover:text-[var(--beats-ink)]"
          }`}
        >
          <Disc3 className="h-5 w-5" />
          <span>Biblioteca</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (onCreateProject) {
              onCreateProject();
            } else {
              navigate("/beats?new=1");
            }
          }}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--beats-ink)] text-[var(--beats-canvas)] transition-transform active:scale-95"
          aria-label="Nuevo proyecto"
        >
          <Plus className="h-5 w-5 stroke-[2.25]" />
        </button>

        <button
          type="button"
          onClick={() => navigate("/profile")}
          className={`flex min-w-[72px] flex-col items-center gap-0.5 px-4 py-1 text-[10px] font-medium transition-colors ${
            isProfile ? "text-[var(--beats-ink)]" : "text-[var(--beats-slate)] hover:text-[var(--beats-ink)]"
          }`}
        >
          <UserIcon className="h-5 w-5" />
          <span>Perfil</span>
        </button>
      </div>
    </nav>
  );
}
