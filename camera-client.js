const FIREBASE_CONFIG = {
    apiKey: "AIzaSyB42uqx7kLei3dE3uLZBUNQgP_uLAzuFkQ",
    authDomain: "horizon-4be45.firebaseapp.com",
    projectId: "horizon-4be45",
    storageBucket: "horizon-4be45.firebasestorage.app",
    messagingSenderId: "955109054720",
    appId: "1:955109054720:web:2b155899d4e14efa377be5",
    measurementId: "G-HD1CMEL7CN"
  };
// Anonymous viewers listen only to the revision, never to the full camera
// document (which also contains coordinates). Use an isolated, in-memory app.
export async function observePublication(id, notify, fail) {
  const [{initializeApp}, db] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js'),
  ]);
  const app = initializeApp(FIREBASE_CONFIG, 'public-camera');
  const store = db.getFirestore(app);
  const status = db.doc(store, 'provider_live_status', id);
  return db.onSnapshot(status, {includeMetadataChanges:true}, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
      notify(undefined);
      return;
    }
    notify(snapshot.exists() ? snapshot.get('version') : null);
  }, fail);
}
