/* Firebase 로그인과 저장소 연결 */
(function (root) {
  // 웹앱에 공개되는 식별값이다. 기록은 로그인과 Firestore 접근 규칙으로 보호한다.
  const CONFIG = {
    apiKey: 'AIzaSyCBUEdf4pfOFGGl74AQF0gUZsnhnPrOgmA',
    authDomain: 'qt-note-1203b.firebaseapp.com',
    projectId: 'qt-note-1203b',
    storageBucket: 'qt-note-1203b.firebasestorage.app',
    messagingSenderId: '116900260581',
    appId: '1:116900260581:web:0490183362f53d70ba020c'
  };
  const SDK = 'https://www.gstatic.com/firebasejs/13.4.0';

  async function load() {
    const [appSdk, authSdk, dbSdk] = await Promise.all(
      ['app', 'auth', 'firestore'].map((name) => import(`${SDK}/firebase-${name}.js`)));
    const app = appSdk.initializeApp(CONFIG);
    const auth = authSdk.getAuth(app);
    const db = dbSdk.getFirestore(app);

    return {
      onUser: (callback) => authSdk.onAuthStateChanged(auth, callback),
      signIn: (email, password) => authSdk.signInWithEmailAndPassword(auth, email, password),
      signOut: () => authSdk.signOut(auth),
      resetPassword: (email) => authSdk.sendPasswordResetEmail(auth, email),

      /* 가입: 계정을 만들고 동의 기록을 저장한다. 기록 저장이 실패하면 방금 만든 계정을 되돌린다. */
      async signUp(email, password, consent) {
        const cred = await authSdk.createUserWithEmailAndPassword(auth, email, password);
        try {
          await dbSdk.setDoc(dbSdk.doc(db, `users/${cred.user.uid}/meta/consent`), consent);
        } catch (err) {
          try { await authSdk.deleteUser(cred.user); } catch (ignore) { /* 아래에서 원래 오류를 알린다 */ }
          throw err;
        }
        return cred;
      },

      /* 탈퇴: 비밀번호 재확인 → 서버 기록 삭제 → 계정 삭제 */
      async deleteAccount(password) {
        const user = auth.currentUser;
        if (!user) throw Object.assign(new Error('no user'), { code: 'auth/no-current-user' });
        await authSdk.reauthenticateWithCredential(user, authSdk.EmailAuthProvider.credential(user.email, password));
        const base = `users/${user.uid}`;
        const entries = await dbSdk.getDocs(dbSdk.collection(db, `${base}/entries`));
        const paths = entries.docs.map((d) => d.ref)
          .concat(['meta/plan', 'meta/prefs', 'meta/consent'].map((p) => dbSdk.doc(db, `${base}/${p}`)));
        for (let i = 0; i < paths.length; i += 400) {
          const batch = dbSdk.writeBatch(db);
          paths.slice(i, i + 400).forEach((ref) => batch.delete(ref));
          await batch.commit();
        }
        await authSdk.deleteUser(user);
      },

      /* 한 사용자의 저장 공간. 오프라인 보관은 앱의 localStorage가 맡는다. */
      backend(uid) {
        const ref = (path) => dbSdk.doc(db, `users/${uid}/${path}`);
        return {
          isOnline: () => navigator.onLine,
          listen(on) {
            const options = { includeMetadataChanges: true };
            const stops = [
              dbSdk.onSnapshot(dbSdk.collection(db, `users/${uid}/entries`), options, (snap) => {
                if (snap.metadata.fromCache) { on.offline(); return; } // 서버에서 확인한 내용만 사용한다.
                on.entries(Object.fromEntries(snap.docs.map((d) => [d.id, d.data()])));
              }, on.error),
              dbSdk.onSnapshot(ref('meta/plan'), options, (snap) => {
                if (!snap.metadata.fromCache) on.plan(snap.exists() ? snap.data() : null);
              }, on.error),
              dbSdk.onSnapshot(ref('meta/prefs'), options, (snap) => {
                if (!snap.metadata.fromCache && on.prefs) on.prefs(snap.exists() ? snap.data() : null);
              }, on.error)
            ];
            return () => stops.forEach((stop) => stop());
          },
          /* 서버의 최신 문서를 읽고 합친 결과를 저장한다. update가 undefined를 돌려주면 그대로 둔다. */
          transact: (path, update) => dbSdk.runTransaction(db, async (tx) => {
            const snap = await tx.get(ref(path));
            const current = snap.exists() ? snap.data() : null;
            const next = update(current);
            if (next === undefined) return current;
            tx.set(ref(path), next);
            return next;
          })
        };
      }
    };
  }

  root.QTFirebase = { load };
})(this);
