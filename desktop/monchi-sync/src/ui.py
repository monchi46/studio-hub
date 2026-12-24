"""Interfaz oscura estilo MonchiHub para MonchiSync (popup flotante + configuración)."""
from __future__ import annotations

from pathlib import Path
import sys
import threading
import tkinter as tk
from tkinter import filedialog, ttk
from typing import Any, Callable

from PIL import Image, ImageTk

from .api_client import MonchiHubApiError, MonchiHubClient
from .config import (
    get_token,
    load_config,
    save_config,
    set_windows_autostart,
)
from .metadata import extract_beat_meta, normalize_track_name
from .watcher import DetectedExport

BG = "#000000"
SURFACE = "#161618"
GROUP = "#1c1c1e"
FILL = "#262629"
BORDER = "#2e2e32"
TEXT = "#ffffff"
MUTED = "#9e9ea6"
OK = "#8fd6a4"
ERR = "#ff8a80"


def _cat_gif_path() -> Path | None:
    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidates.append(Path(meipass) / "assets" / "idle_sentado.gif")
        candidates.append(Path(sys.executable).resolve().parent / "assets" / "idle_sentado.gif")
    root = Path(__file__).resolve().parents[1]
    candidates.append(root / "assets" / "idle_sentado.gif")
    candidates.append(root.parent / "yt-to-mp3" / "web" / "mascot" / "idle_sentado.gif")
    for c in candidates:
        if c.is_file():
            return c
    return None


def _load_cat_photo(size: int = 44) -> ImageTk.PhotoImage | None:
    p = _cat_gif_path()
    if not p:
        return None
    try:
        im = Image.open(p)
        im.seek(0)
        im = im.convert("RGBA")
        bbox = im.getbbox()
        if bbox:
            im = im.crop(bbox)
        im.thumbnail((size, size), Image.Resampling.NEAREST)
        return ImageTk.PhotoImage(im)
    except Exception:
        return None


def _style_ttk(root: tk.Misc) -> None:
    style = ttk.Style(root)
    try:
        style.theme_use("clam")
    except Exception:
        pass
    style.configure(
        "Dark.TCombobox",
        fieldbackground=FILL,
        background=GROUP,
        foreground=TEXT,
        arrowcolor=TEXT,
        bordercolor=BORDER,
        lightcolor=BORDER,
        darkcolor=BORDER,
        padding=6,
    )


class ExportPopup:
    """Tarjeta flotante en la esquina inferior derecha tras exportar desde FL Studio."""

    def __init__(
        self,
        root: tk.Tk,
        client: MonchiHubClient,
        detected: DetectedExport,
        on_open_settings: Callable[[], None],
    ) -> None:
        self.root = root
        self.client = client
        self.detected = detected
        self.on_open_settings = on_open_settings
        self.cfg = load_config()

        self.win = tk.Toplevel(root)
        self.win.title("MonchiSync · Subir beat")
        self.win.configure(bg=SURFACE, highlightthickness=1, highlightbackground=BORDER)
        self.win.attributes("-topmost", True)
        self.win.resizable(False, False)

        self._cat_img = _load_cat_photo(38)
        self._projects: list[dict[str, Any]] = []
        self._matched_track: dict[str, Any] | None = None
        self._selected_file: Path = detected.pick_primary(str(self.cfg.get("prefer_format") or "wav"))
        self._meta = extract_beat_meta(self._selected_file)
        self._share_url = ""

        self._build_ui()
        self._position_bottom_right()
        self._load_projects_async()

    def _position_bottom_right(self) -> None:
        self.win.update_idletasks()
        w = max(410, self.win.winfo_reqwidth())
        h = self.win.winfo_reqheight()
        sw = self.win.winfo_screenwidth()
        sh = self.win.winfo_screenheight()
        x = max(12, sw - w - 20)
        y = max(12, sh - h - 64)
        self.win.geometry(f"{w}x{h}+{x}+{y}")

    def _build_ui(self) -> None:
        _style_ttk(self.win)
        pad = tk.Frame(self.win, bg=SURFACE, padx=16, pady=14)
        pad.pack(fill="both", expand=True)

        # Header
        hdr = tk.Frame(pad, bg=SURFACE)
        hdr.pack(fill="x")
        if self._cat_img:
            tk.Label(hdr, image=self._cat_img, bg=SURFACE).pack(side="left", padx=(0, 10))
        hdr_txt = tk.Frame(hdr, bg=SURFACE)
        hdr_txt.pack(side="left", fill="x", expand=True)
        tk.Label(
            hdr_txt,
            text="Beat exportado de FL Studio",
            bg=SURFACE,
            fg=TEXT,
            font=("Segoe UI", 11, "bold"),
            anchor="w",
        ).pack(fill="x")
        mb = self._meta.size_bytes / (1024 * 1024)
        self.file_lbl = tk.Label(
            hdr_txt,
            text=f"{self._selected_file.name}  ·  {mb:.1f} MB",
            bg=SURFACE,
            fg=MUTED,
            font=("Consolas", 9),
            anchor="w",
        )
        self.file_lbl.pack(fill="x")

        tk.Button(
            hdr,
            text="✕",
            command=self.win.destroy,
            bg=GROUP,
            fg=MUTED,
            activebackground=FILL,
            activeforeground=TEXT,
            bd=0,
            padx=8,
            pady=2,
            cursor="hand2",
        ).pack(side="right", anchor="n")

        # Si FL Studio exportó WAV + MP3 a la vez, dejar elegir formato
        if len(self.detected.files) > 1:
            fmt_row = tk.Frame(pad, bg=SURFACE)
            fmt_row.pack(fill="x", pady=(8, 0))
            tk.Label(fmt_row, text="Archivo:", bg=SURFACE, fg=MUTED, font=("Segoe UI", 9)).pack(side="left")
            self.fmt_var = tk.StringVar(value=self._selected_file.name)
            for f in self.detected.files:
                tk.Radiobutton(
                    fmt_row,
                    text=f.suffix.upper().lstrip("."),
                    variable=self.fmt_var,
                    value=f.name,
                    command=lambda p=f: self._switch_file(p),
                    bg=SURFACE,
                    fg=TEXT,
                    selectcolor=GROUP,
                    activebackground=SURFACE,
                    activeforeground=TEXT,
                    font=("Consolas", 9, "bold"),
                ).pack(side="left", padx=(8, 0))

        # Campos Título + BPM + Key
        form = tk.Frame(pad, bg=SURFACE)
        form.pack(fill="x", pady=(10, 0))

        tk.Label(form, text="TÍTULO", bg=SURFACE, fg=MUTED, font=("Segoe UI", 8, "bold")).grid(
            row=0, column=0, sticky="w"
        )
        self.title_var = tk.StringVar(value=self._meta.title)
        tk.Entry(
            form,
            textvariable=self.title_var,
            bg=FILL,
            fg=TEXT,
            insertbackground=TEXT,
            bd=0,
            highlightthickness=1,
            highlightbackground=BORDER,
            font=("Segoe UI", 10),
        ).grid(row=1, column=0, columnspan=3, sticky="ew", ipady=5, pady=(2, 8))

        tk.Label(form, text="BPM", bg=SURFACE, fg=MUTED, font=("Segoe UI", 8, "bold")).grid(
            row=2, column=0, sticky="w"
        )
        tk.Label(form, text="KEY", bg=SURFACE, fg=MUTED, font=("Segoe UI", 8, "bold")).grid(
            row=2, column=1, sticky="w", padx=(8, 0)
        )
        tk.Label(form, text="NOTAS (OPC.)", bg=SURFACE, fg=MUTED, font=("Segoe UI", 8, "bold")).grid(
            row=2, column=2, sticky="w", padx=(8, 0)
        )

        self.bpm_var = tk.StringVar(value=str(self._meta.bpm) if self._meta.bpm else "")
        self.key_var = tk.StringVar(value=self._meta.musical_key)
        self.notes_var = tk.StringVar(value="")

        tk.Entry(
            form, textvariable=self.bpm_var, width=8, bg=FILL, fg=TEXT, insertbackground=TEXT,
            bd=0, highlightthickness=1, highlightbackground=BORDER, font=("Consolas", 10),
        ).grid(row=3, column=0, sticky="ew", ipady=5)
        tk.Entry(
            form, textvariable=self.key_var, width=8, bg=FILL, fg=TEXT, insertbackground=TEXT,
            bd=0, highlightthickness=1, highlightbackground=BORDER, font=("Consolas", 10),
        ).grid(row=3, column=1, sticky="ew", ipady=5, padx=(8, 0))
        tk.Entry(
            form, textvariable=self.notes_var, bg=FILL, fg=TEXT, insertbackground=TEXT,
            bd=0, highlightthickness=1, highlightbackground=BORDER, font=("Segoe UI", 10),
        ).grid(row=3, column=2, sticky="ew", ipady=5, padx=(8, 0))

        form.columnconfigure(0, weight=1)
        form.columnconfigure(1, weight=1)
        form.columnconfigure(2, weight=3)

        # Proyecto destino
        proj_row = tk.Frame(pad, bg=SURFACE)
        proj_row.pack(fill="x", pady=(10, 0))
        tk.Label(proj_row, text="PROYECTO EN MIS BEATS", bg=SURFACE, fg=MUTED, font=("Segoe UI", 8, "bold")).pack(
            anchor="w"
        )
        proj_sel = tk.Frame(proj_row, bg=SURFACE)
        proj_sel.pack(fill="x", pady=(2, 0))
        self.proj_var = tk.StringVar(value="Cargando proyectos…")
        self.proj_combo = ttk.Combobox(
            proj_sel,
            textvariable=self.proj_var,
            state="readonly",
            style="Dark.TCombobox",
            font=("Segoe UI", 10),
        )
        self.proj_combo.pack(side="left", fill="x", expand=True)
        self.proj_combo.bind("<<ComboboxSelected>>", lambda _e: self._check_existing_version_async())

        # Banner detección automática de versión (v2 / v3)
        self.ver_frame = tk.Frame(pad, bg=GROUP, padx=10, pady=6)
        self.as_version_var = tk.BooleanVar(value=True)
        self.ver_check = tk.Checkbutton(
            self.ver_frame,
            text="",
            variable=self.as_version_var,
            bg=GROUP,
            fg=OK,
            selectcolor=FILL,
            activebackground=GROUP,
            activeforeground=OK,
            font=("Segoe UI", 9, "bold"),
        )
        self.ver_check.pack(anchor="w")

        # Estado
        self.status_lbl = tk.Label(
            pad, text="", bg=SURFACE, fg=MUTED, font=("Segoe UI", 9), anchor="w", wraplength=375, justify="left"
        )
        self.status_lbl.pack(fill="x", pady=(8, 0))

        # Botones
        btns = tk.Frame(pad, bg=SURFACE)
        btns.pack(fill="x", pady=(10, 0))
        self.ignore_btn = tk.Button(
            btns,
            text="Ignorar",
            command=self.win.destroy,
            bg=GROUP,
            fg=MUTED,
            activebackground=FILL,
            activeforeground=TEXT,
            bd=0,
            padx=14,
            pady=8,
            font=("Segoe UI", 9, "bold"),
            cursor="hand2",
        )
        self.ignore_btn.pack(side="left")

        self.copy_btn = tk.Button(
            btns,
            text="Copiar enlace /s/",
            command=self._copy_share_link,
            bg=GROUP,
            fg=OK,
            activebackground=FILL,
            activeforeground=TEXT,
            bd=0,
            padx=12,
            pady=8,
            font=("Segoe UI", 9, "bold"),
            cursor="hand2",
        )

        self.upload_btn = tk.Button(
            btns,
            text="Subir a Mis Beats",
            command=self._start_upload,
            bg=TEXT,
            fg=BG,
            activebackground="#e5e5ea",
            activeforeground=BG,
            bd=0,
            padx=18,
            pady=8,
            font=("Segoe UI", 9, "bold"),
            cursor="hand2",
        )
        self.upload_btn.pack(side="right")

    def _switch_file(self, path: Path) -> None:
        self._selected_file = path
        self._meta = extract_beat_meta(path)
        mb = self._meta.size_bytes / (1024 * 1024)
        self.file_lbl.config(text=f"{path.name}  ·  {mb:.1f} MB")

    def _load_projects_async(self) -> None:
        if not get_token():
            self.status_lbl.config(text="Inicia sesión en MonchiSync para subir beats.", fg=ERR)
            self.upload_btn.config(text="Iniciar sesión", command=self._open_login)
            return

        self.status_lbl.config(text="Conectando con MonchiHub…", fg=MUTED)

        def _work() -> None:
            try:
                projs = self.client.list_projects()
                self.root.after(0, lambda: self._on_projects_loaded(projs))
            except Exception as exc:
                msg = str(exc)
                self.root.after(0, lambda: self.status_lbl.config(text=msg, fg=ERR))

        threading.Thread(target=_work, daemon=True).start()

    def _open_login(self) -> None:
        self.win.destroy()
        self.on_open_settings()

    def _on_projects_loaded(self, projs: list[dict[str, Any]]) -> None:
        self._projects = projs
        if not projs:
            self.proj_combo["values"] = ["+ Crear proyecto «Mis Beats FL»"]
            self.proj_var.set("+ Crear proyecto «Mis Beats FL»")
            self.status_lbl.config(text="Se creará tu primer proyecto al subir.", fg=MUTED)
            return

        labels = [str(p.get("title") or "Sin título") for p in projs]
        self.proj_combo["values"] = labels
        def_id = str(self.cfg.get("default_project_id") or "")
        idx = 0
        for i, p in enumerate(projs):
            if str(p.get("id")) == def_id:
                idx = i
                break
        self.proj_combo.current(idx)
        self.status_lbl.config(text="Listo para subir.", fg=MUTED)
        self._check_existing_version_async()

    def _selected_project(self) -> dict[str, Any] | None:
        idx = self.proj_combo.current()
        if 0 <= idx < len(self._projects):
            return self._projects[idx]
        return None

    def _check_existing_version_async(self) -> None:
        proj = self._selected_project()
        if not proj:
            return
        pid = str(proj["id"])
        target_norm = normalize_track_name(self.title_var.get() or self._meta.title)

        def _work() -> None:
            try:
                detail = self.client.get_project_detail(pid)
                match = None
                for tr in detail.get("tracks") or []:
                    if normalize_track_name(str(tr.get("title") or "")) == target_norm and target_norm:
                        match = tr
                        break
                self.root.after(0, lambda: self._show_version_match(match))
            except Exception:
                pass

        threading.Thread(target=_work, daemon=True).start()

    def _show_version_match(self, match: dict[str, Any] | None) -> None:
        self._matched_track = match
        if match:
            n_ver = len(match.get("versions") or []) + 1
            self.ver_check.config(
                text=f"Ya existe «{match.get('title')}» → Subir como v{n_ver}"
            )
            self.as_version_var.set(True)
            self.ver_frame.pack(fill="x", pady=(8, 0), before=self.status_lbl)
        else:
            self.ver_frame.pack_forget()
        self._position_bottom_right()

    def _start_upload(self) -> None:
        self.upload_btn.config(state="disabled", text="Subiendo…")
        self.status_lbl.config(text="Subiendo archivo a MonchiHub…", fg=MUTED)

        title = self.title_var.get().strip() or self._meta.title
        raw_bpm = self.bpm_var.get().strip()
        bpm = int(raw_bpm) if raw_bpm.isdigit() else None
        key = self.key_var.get().strip()
        notes = self.notes_var.get().strip()
        proj = self._selected_project()
        match = self._matched_track if self.as_version_var.get() else None
        fpath = self._selected_file

        def _work() -> None:
            try:
                target_proj = proj
                if target_proj is None:
                    created = self.client.create_project("Mis Beats FL")
                    target_proj = created.get("project") or created
                pid = str(target_proj["id"])
                slug = str(target_proj.get("share_slug") or "")

                # Recordar último proyecto usado
                cfg = load_config()
                cfg["default_project_id"] = pid
                save_config(cfg)

                if match:
                    self.client.upload_new_version(str(match["id"]), fpath, notes=notes)
                    msg = f"¡Subida nueva versión de «{match.get('title')}»!"
                else:
                    self.client.upload_new_track(
                        pid,
                        fpath,
                        title=title,
                        bpm=bpm,
                        musical_key=key,
                        notes=notes,
                    )
                    msg = f"¡Beat «{title}» subido a {target_proj.get('title')}!"

                share = f"{self.client.web_url}/s/{slug}" if slug else f"{self.client.web_url}/beats/{pid}"
                self.root.after(0, lambda: self._on_upload_ok(msg, share))
            except MonchiHubApiError as exc:
                self.root.after(0, lambda: self._on_upload_err(str(exc)))
            except Exception as exc:
                self.root.after(0, lambda: self._on_upload_err(f"Error inesperado: {exc}"))

        threading.Thread(target=_work, daemon=True).start()

    def _on_upload_ok(self, msg: str, share_url: str) -> None:
        self._share_url = share_url
        self.status_lbl.config(text=msg, fg=OK)
        self.upload_btn.config(state="normal", text="Cerrar", command=self.win.destroy)
        self.copy_btn.pack(side="right", padx=(0, 8))
        self._position_bottom_right()

    def _on_upload_err(self, err: str) -> None:
        self.status_lbl.config(text=err, fg=ERR)
        self.upload_btn.config(state="normal", text="Reintentar")

    def _copy_share_link(self) -> None:
        if not self._share_url:
            return
        self.win.clipboard_clear()
        self.win.clipboard_append(self._share_url)
        self.copy_btn.config(text="¡Enlace copiado!")


class SettingsWindow:
    """Ventana de configuración inicial: cuenta MonchiHub, carpeta de FL Studio y arranque."""

    def __init__(
        self,
        root: tk.Tk,
        client: MonchiHubClient,
        on_config_saved: Callable[[dict[str, Any]], None],
        on_manual_upload: Callable[[Path], None],
    ) -> None:
        self.root = root
        self.client = client
        self.on_config_saved = on_config_saved
        self.on_manual_upload = on_manual_upload
        self.cfg = load_config()

        self.win = tk.Toplevel(root)
        self.win.title("MonchiSync · Configuración")
        self.win.configure(bg=BG)
        self.win.resizable(False, False)
        self._cat_img = _load_cat_photo(48)
        self._build_ui()

    def _build_ui(self) -> None:
        pad = tk.Frame(self.win, bg=BG, padx=22, pady=20)
        pad.pack(fill="both", expand=True)

        # Cabecera
        hdr = tk.Frame(pad, bg=BG)
        hdr.pack(fill="x", pady=(0, 14))
        if self._cat_img:
            tk.Label(hdr, image=self._cat_img, bg=BG).pack(side="left", padx=(0, 12))
        txt = tk.Frame(hdr, bg=BG)
        txt.pack(side="left", fill="x")
        tk.Label(txt, text="MonchiSync", bg=BG, fg=TEXT, font=("Segoe UI", 14, "bold")).pack(anchor="w")
        tk.Label(
            txt,
            text="Exporta en FL Studio → sube a Mis Beats al instante",
            bg=BG,
            fg=MUTED,
            font=("Segoe UI", 9),
        ).pack(anchor="w")

        # Bloque cuenta
        acc = tk.Frame(pad, bg=GROUP, padx=14, pady=12, highlightthickness=1, highlightbackground=BORDER)
        acc.pack(fill="x", pady=(0, 12))
        tk.Label(acc, text="CUENTA DE MONCHIHUB", bg=GROUP, fg=MUTED, font=("Segoe UI", 8, "bold")).pack(anchor="w")

        has_tok = bool(get_token())
        self.user_var = tk.StringVar(value=str(self.cfg.get("username") or ""))
        self.pass_var = tk.StringVar(value="")

        self.acc_status = tk.Label(
            acc,
            text=f"Conectado como @{self.user_var.get()}" if has_tok else "Sin iniciar sesión",
            bg=GROUP,
            fg=OK if has_tok else MUTED,
            font=("Segoe UI", 9, "bold"),
        )
        self.acc_status.pack(anchor="w", pady=(4, 8))

        row_u = tk.Frame(acc, bg=GROUP)
        row_u.pack(fill="x", pady=(0, 6))
        tk.Label(row_u, text="Usuario", bg=GROUP, fg=MUTED, width=10, anchor="w", font=("Segoe UI", 9)).pack(
            side="left"
        )
        tk.Entry(
            row_u, textvariable=self.user_var, bg=FILL, fg=TEXT, insertbackground=TEXT,
            bd=0, highlightthickness=1, highlightbackground=BORDER, font=("Segoe UI", 10),
        ).pack(side="left", fill="x", expand=True, ipady=4)

        row_p = tk.Frame(acc, bg=GROUP)
        row_p.pack(fill="x", pady=(0, 8))
        tk.Label(row_p, text="Contraseña", bg=GROUP, fg=MUTED, width=10, anchor="w", font=("Segoe UI", 9)).pack(
            side="left"
        )
        tk.Entry(
            row_p, textvariable=self.pass_var, show="•", bg=FILL, fg=TEXT, insertbackground=TEXT,
            bd=0, highlightthickness=1, highlightbackground=BORDER, font=("Segoe UI", 10),
        ).pack(side="left", fill="x", expand=True, ipady=4)

        acc_btns = tk.Frame(acc, bg=GROUP)
        acc_btns.pack(fill="x")
        self.login_btn = tk.Button(
            acc_btns,
            text="Conectar cuenta",
            command=self._do_login,
            bg=TEXT,
            fg=BG,
            bd=0,
            padx=14,
            pady=6,
            font=("Segoe UI", 9, "bold"),
            cursor="hand2",
        )
        self.login_btn.pack(side="right")

        # Bloque carpeta vigilada
        fld = tk.Frame(pad, bg=GROUP, padx=14, pady=12, highlightthickness=1, highlightbackground=BORDER)
        fld.pack(fill="x", pady=(0, 12))
        tk.Label(
            fld, text="CARPETA DE EXPORTACIONES DE FL STUDIO", bg=GROUP, fg=MUTED, font=("Segoe UI", 8, "bold")
        ).pack(anchor="w")

        f_row = tk.Frame(fld, bg=GROUP)
        f_row.pack(fill="x", pady=(6, 8))
        self.folder_var = tk.StringVar(value=str(self.cfg.get("watch_folder") or ""))
        tk.Entry(
            f_row, textvariable=self.folder_var, width=38, bg=FILL, fg=TEXT, insertbackground=TEXT,
            bd=0, highlightthickness=1, highlightbackground=BORDER, font=("Consolas", 9),
        ).pack(side="left", fill="x", expand=True, ipady=5)
        tk.Button(
            f_row,
            text="Elegir…",
            command=self._pick_folder,
            bg=FILL,
            fg=TEXT,
            bd=0,
            padx=10,
            pady=5,
            font=("Segoe UI", 9, "bold"),
            cursor="hand2",
        ).pack(side="left", padx=(6, 0))

        self.autostart_var = tk.BooleanVar(value=bool(self.cfg.get("auto_start", True)))
        tk.Checkbutton(
            fld,
            text="Arrancar automáticamente con Windows (en segundo plano)",
            variable=self.autostart_var,
            bg=GROUP,
            fg=TEXT,
            selectcolor=FILL,
            activebackground=GROUP,
            activeforeground=TEXT,
            font=("Segoe UI", 9),
        ).pack(anchor="w")

        # Pie
        foot = tk.Frame(pad, bg=BG)
        foot.pack(fill="x", pady=(6, 0))
        tk.Button(
            foot,
            text="Subir beat ahora…",
            command=self._pick_manual_file,
            bg=GROUP,
            fg=TEXT,
            bd=0,
            padx=12,
            pady=8,
            font=("Segoe UI", 9, "bold"),
            cursor="hand2",
        ).pack(side="left")

        tk.Button(
            foot,
            text="Guardar y minimizar a bandeja",
            command=self._save_and_close,
            bg=TEXT,
            fg=BG,
            bd=0,
            padx=16,
            pady=8,
            font=("Segoe UI", 9, "bold"),
            cursor="hand2",
        ).pack(side="right")

    def _pick_folder(self) -> None:
        chosen = filedialog.askdirectory(
            parent=self.win,
            title="Elige la carpeta donde exportas tus beats en FL Studio",
            initialdir=self.folder_var.get() or None,
        )
        if chosen:
            self.folder_var.set(chosen)

    def _pick_manual_file(self) -> None:
        chosen = filedialog.askopenfilename(
            parent=self.win,
            title="Elegir beat para subir a MonchiHub",
            filetypes=[("Audio", "*.wav *.mp3 *.flac *.aiff *.m4a")],
        )
        if chosen:
            self.on_manual_upload(Path(chosen))

    def _do_login(self) -> None:
        u = self.user_var.get().strip()
        p = self.pass_var.get()
        if not u or not p:
            self.acc_status.config(text="Introduce usuario y contraseña.", fg=ERR)
            return
        self.login_btn.config(state="disabled", text="Conectando…")
        self.acc_status.config(text="Despertando servidor y validando…", fg=MUTED)

        def _work() -> None:
            try:
                res = self.client.login(u, p)
                uname = (res.get("user") or {}).get("username") or u
                self.root.after(0, lambda: self._on_login_ok(str(uname)))
            except Exception as exc:
                self.root.after(0, lambda: self._on_login_err(str(exc)))

        threading.Thread(target=_work, daemon=True).start()

    def _on_login_ok(self, uname: str) -> None:
        self.pass_var.set("")
        self.login_btn.config(state="normal", text="Conectar cuenta")
        self.acc_status.config(text=f"Conectado como @{uname}", fg=OK)

    def _on_login_err(self, msg: str) -> None:
        self.login_btn.config(state="normal", text="Conectar cuenta")
        self.acc_status.config(text=msg, fg=ERR)

    def _save_and_close(self) -> None:
        cfg = load_config()
        cfg["watch_folder"] = self.folder_var.get().strip()
        cfg["auto_start"] = bool(self.autostart_var.get())
        save_config(cfg)
        set_windows_autostart(cfg["auto_start"])
        self.on_config_saved(cfg)
        self.win.destroy()
