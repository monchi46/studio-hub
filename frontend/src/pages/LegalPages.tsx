import { Link } from "react-router-dom";

function LegalLayout({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <p className="font-mono text-xs uppercase tracking-widest text-[var(--text-secondary)]">
          MonchiHub
        </p>
        <h1 className="mt-2 text-3xl font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Última actualización: {updated}
        </p>
        <div className="mt-8 space-y-6 text-sm leading-6 text-[var(--text-secondary)] [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-[var(--text-primary)] [&_strong]:text-[var(--text-primary)]">
          {children}
        </div>
        <nav className="mt-12 flex flex-wrap gap-x-6 gap-y-1 border-t border-[var(--border-subtle)] pt-6 pb-[env(safe-area-inset-bottom,0px)] text-sm">
          <Link className="inline-flex min-h-[44px] items-center underline md:min-h-0" to="/privacidad">
            Privacidad
          </Link>
          <Link className="inline-flex min-h-[44px] items-center underline md:min-h-0" to="/terminos">
            Términos
          </Link>
          <Link className="inline-flex min-h-[44px] items-center underline md:min-h-0" to="/">
            Volver a MonchiHub
          </Link>
        </nav>
      </div>
    </main>
  );
}

export function PrivacyPage() {
  return (
    <LegalLayout title="Política de privacidad" updated="15 de diciembre de 2026">
      <section>
        <h2>Qué es MonchiHub</h2>
        <p>
          MonchiHub es una aplicación personal para gestionar beats y proyectos
          musicales: subir canciones, organizarlas en proyectos, reproducir
          previews y compartir enlaces. No es un servicio público de venta ni
          una red social.
        </p>
      </section>
      <section>
        <h2>Datos que se guardan</h2>
        <p>
          Para funcionar, la aplicación guarda los datos de la cuenta de
          usuario (nombre de usuario y datos necesarios para iniciar sesión),
          los proyectos y beats que el usuario sube, y metadatos de esos
          archivos como título, duración, BPM o portada. No se venden datos
          personales ni se usan para publicidad.
        </p>
      </section>
      <section>
        <h2>Google Drive</h2>
        <p>
          MonchiHub usa Google Drive únicamente para guardar los archivos
          originales que el propio usuario sube a la aplicación, con el
          permiso limitado <strong>drive.file</strong>. Ese permiso solo da
          acceso a los archivos creados o abiertos por la propia aplicación,
          no al resto del Drive del usuario. Los archivos no se comparten con
          terceros salvo cuando el usuario genera un enlace compartido.
        </p>
      </section>
      <section>
        <h2>Otros servicios</h2>
        <p>
          Las previews de audio y portadas se almacenan en Backblaze B2 y los
          datos de la aplicación en una base de datos Neon. Estos servicios
          actúan solo como almacenamiento técnico de la aplicación.
        </p>
      </section>
      <section>
        <h2>Contacto</h2>
        <p>
          Para cualquier duda sobre privacidad o para pedir la eliminación de
          datos, contacta con el administrador a través de la propia
          aplicación MonchiHub.
        </p>
      </section>
    </LegalLayout>
  );
}

export function TermsPage() {
  return (
    <LegalLayout title="Términos de uso" updated="15 de diciembre de 2026">
      <section>
        <h2>Uso de la aplicación</h2>
        <p>
          MonchiHub es una herramienta personal de gestión de beats y
          proyectos musicales. Al usarla aceptas subir solo contenido sobre el
          que tienes derechos o permiso de uso.
        </p>
      </section>
      <section>
        <h2>Contenido del usuario</h2>
        <p>
          Los archivos que subes siguen siendo tuyos. La aplicación los guarda
          para que puedas reproducirlos, organizarlos y compartirlos mediante
          los enlaces que tú generes. Eres responsable del contenido que
          compartas.
        </p>
      </section>
      <section>
        <h2>Disponibilidad</h2>
        <p>
          La aplicación se ofrece tal cual, sin garantía de disponibilidad
          continua. Se recomienda mantener copia propia de los archivos
          originales importantes.
        </p>
      </section>
      <section>
        <h2>Contacto</h2>
        <p>
          Para cualquier duda sobre estos términos, contacta con el
          administrador a través de la propia aplicación MonchiHub.
        </p>
      </section>
    </LegalLayout>
  );
}
