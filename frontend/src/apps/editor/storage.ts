import type { EditorProject } from "./model";

const DB_NAME = "monchihub-editor-v1";
const DB_VERSION = 1;
const STORE_PROJECTS = "projects";
const STORE_BLOBS = "blobs";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("No se pudo abrir IndexedDB"));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error("IndexedDB bloqueada por otra pestaña"));
    };
  });
  return dbPromise;
}

function blobKey(projectId: string, mediaId: string): string {
  return `${projectId}::${mediaId}`;
}

export async function listEditorProjects(): Promise<EditorProject[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, "readonly");
    const req = tx.objectStore(STORE_PROJECTS).getAll();
    req.onsuccess = () => {
      const list = (req.result as EditorProject[]) ?? [];
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error ?? new Error("Error leyendo proyectos"));
  });
}

export async function getEditorProject(id: string): Promise<EditorProject | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, "readonly");
    const req = tx.objectStore(STORE_PROJECTS).get(id);
    req.onsuccess = () => resolve((req.result as EditorProject) ?? null);
    req.onerror = () => reject(req.error ?? new Error("Error cargando proyecto"));
  });
}

export async function saveEditorProject(project: EditorProject): Promise<void> {
  const db = await openDb();
  const payload: EditorProject = { ...project, updatedAt: Date.now() };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, "readwrite");
    tx.objectStore(STORE_PROJECTS).put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Error guardando proyecto"));
  });
}

export async function deleteEditorProject(projectId: string): Promise<void> {
  const db = await openDb();
  const project = await getEditorProject(projectId).catch(() => null);
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_BLOBS], "readwrite");
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    if (project?.media) {
      const blobStore = tx.objectStore(STORE_BLOBS);
      for (const m of project.media) {
        blobStore.delete(blobKey(projectId, m.id));
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Error eliminando proyecto"));
  });
}

export async function saveMediaBlob(
  projectId: string,
  mediaId: string,
  blob: Blob
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, "readwrite");
    tx.objectStore(STORE_BLOBS).put(blob, blobKey(projectId, mediaId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Error guardando archivo local"));
  });
}

export async function getMediaBlob(
  projectId: string,
  mediaId: string
): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, "readonly");
    const req = tx.objectStore(STORE_BLOBS).get(blobKey(projectId, mediaId));
    req.onsuccess = () => resolve((req.result as Blob) ?? null);
    req.onerror = () => reject(req.error ?? new Error("Error leyendo archivo local"));
  });
}

export async function loadAllProjectBlobs(
  project: EditorProject
): Promise<{ blobs: Map<string, Blob>; missingNames: string[] }> {
  const blobs = new Map<string, Blob>();
  const missingNames: string[] = [];
  for (const asset of project.media) {
    try {
      const b = await getMediaBlob(project.id, asset.id);
      if (b) {
        blobs.set(asset.id, b);
      } else {
        missingNames.push(asset.name);
      }
    } catch {
      missingNames.push(asset.name);
    }
  }
  return { blobs, missingNames };
}

/** Elimina de IndexedDB los blobs huérfanos de un proyecto que ya no están en project.media. */
export async function pruneUnusedProjectBlobs(project: EditorProject): Promise<void> {
  const db = await openDb();
  const prefix = `${project.id}::`;
  const validKeys = new Set(project.media.map((m) => blobKey(project.id, m.id)));
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_BLOBS, "readwrite");
    const store = tx.objectStore(STORE_BLOBS);
    const req = store.getAllKeys();
    req.onsuccess = () => {
      const keys = (req.result as IDBValidKey[]) ?? [];
      for (const k of keys) {
        if (typeof k === "string" && k.startsWith(prefix) && !validKeys.has(k)) {
          store.delete(k);
        }
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/** Duplica un proyecto junto con sus archivos locales en IndexedDB (útil como plantilla). */
export async function duplicateEditorProject(
  projectId: string,
  newId: string
): Promise<EditorProject | null> {
  const orig = await getEditorProject(projectId);
  if (!orig) return null;
  const now = Date.now();
  const copy: EditorProject = {
    ...orig,
    id: newId,
    title: `${orig.title} (copia)`,
    createdAt: now,
    updatedAt: now,
  };
  await saveEditorProject(copy);
  for (const m of orig.media) {
    const blob = await getMediaBlob(orig.id, m.id).catch(() => null);
    if (blob) {
      await saveMediaBlob(copy.id, m.id, blob);
    }
  }
  return copy;
}
