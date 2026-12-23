/* Service Worker Web Share Target receiver for YTDLnis -> Soheil Clipper Studio */

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('soheil_shared_media', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('videos')) {
        db.createObjectStore('videos');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSharedVideoFile(file) {
  const db = await openShareDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('videos', 'readwrite');
    const store = tx.objectStore('videos');
    store.put(
      {
        file,
        name: file.name || 'ytdlnis_clip.mp4',
        type: file.type || 'video/mp4',
        savedAt: Date.now(),
      },
      'pending'
    );
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname === '/share-receive') {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          let sharedFile = formData.get('video');
          if (!(sharedFile instanceof File)) {
            for (const val of formData.values()) {
              if (val instanceof File && val.size > 0) {
                sharedFile = val;
                break;
              }
            }
          }
          if (sharedFile instanceof File && sharedFile.size > 0) {
            await saveSharedVideoFile(sharedFile);
            return Response.redirect('/?shared=1', 303);
          }
          return Response.redirect('/?shared=empty', 303);
        } catch {
          return Response.redirect('/?shared=error', 303);
        }
      })()
    );
  }
});
