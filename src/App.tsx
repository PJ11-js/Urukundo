import React, { useState, useEffect, useRef } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs, query, where, addDoc, serverTimestamp, updateDoc, onSnapshot } from 'firebase/firestore';
import { auth, db } from './firebase';
import { AppScreen, UserProfile, ChatSession } from './types';
import { getCurrentPosition, calculateDistance, reverseGeocode } from './services/locationService';
import { registerPush, notifyUser } from './services/pushService';
import { fetchDiscoveryProfiles, syncMyDiscoveryProfile, loadLikedIds, saveLikedIds } from './services/discoveryService';
import LoginScreen from './components/LoginScreen';
import LegalScreen from './components/LegalScreen';
import SetupScreen from './components/SetupScreen';
import DiscoveryScreen from './components/DiscoveryScreen';
import MessagesScreen from './components/MessagesScreen';
import ProfileSearchModal from './components/ProfileSearchModal';
import ProfileScreen from './components/ProfileScreen';
import ChatDetailScreen from './components/ChatDetailScreen';
import LikesScreen from './components/LikesScreen';
import FeedbackScreen from './components/FeedbackScreen';
import InstallBanner from './components/InstallBanner';
import PlayTesterBanner from './components/PlayTesterBanner';
import { isAndroid, isInPlayApp } from './services/installPrompt';
import GenderUpdateScreen from './components/GenderUpdateScreen';
import BottomNav from './components/BottomNav';
import ThemeToggle, { Theme } from './components/ThemeToggle';
import CallScreen from './components/CallScreen';
import { createCallDoc, declineCall } from './services/callService';
import { cloudinaryUrl } from './services/cloudinaryService';
import { startRingtone, stopRingtone } from './services/ringtone';

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [lang, setLang] = useState<'fr' | 'en'>((localStorage.getItem('urukundo_lang') as 'fr' | 'en') || 'fr');
  const [hasAcceptedLegal, setHasAcceptedLegal] = useState(localStorage.getItem('urukundo_legal_accepted') === 'true');
  const [currentScreen, setCurrentScreen] = useState<AppScreen>(AppScreen.DISCOVERY);
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [allRealUsers, setAllRealUsers] = useState<UserProfile[]>([]);
  const [countryFilter, setCountryFilter] = useState('');
  // Personnes à qui j'ai déjà envoyé un like (en attente de réponse) : on ne les
  // remontre pas dans la découverte, sinon un petit nombre de profils tourne en boucle.
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  // Profils déjà swipés pendant cette session (like ou non) : ne réapparaissent
  // pas quand la liste est recalculée, seulement après "Recharger".
  const swipedRef = useRef<Set<string>>(new Set());
  const [showSearch, setShowSearch] = useState(false);
  const partnerCache = useRef<Map<string, { profile: UserProfile; at: number }>>(new Map());
  const [matches, setMatches] = useState<ChatSession[]>([]);
  const [activeChat, setActiveChat] = useState<ChatSession | null>(null);
  const [likesCount, setLikesCount] = useState(0);
  const [showFeedback, setShowFeedback] = useState(false);
  const [needsGenderUpdate, setNeedsGenderUpdate] = useState(false);
  const [theme, setTheme] = useState<Theme>((localStorage.getItem('urukundo_theme') as Theme) || 'light');
  const likesUnsubRef = useRef<(() => void) | null>(null);
  const [lastSwipe, setLastSwipe] = useState<{ profile: UserProfile; likeDocId?: string; prevSuperLikeAt?: number } | null>(null);
  const [incomingCall, setIncomingCall] = useState<{ id: string; callerId: string; type: 'audio' | 'video'; offer?: any; callerProfile: UserProfile } | null>(null);
  const [matchCelebration, setMatchCelebration] = useState<UserProfile | null>(null);
  const [activeCall, setActiveCall] = useState<{ callId: string; partner: UserProfile; type: 'audio' | 'video'; role: 'caller' | 'callee'; offer?: any } | null>(null);

  const handleLangSelect = (l: 'fr' | 'en') => {
    setLang(l);
    localStorage.setItem('urukundo_lang', l);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Statut "En ligne" / "Actif récemment" fiable : on rafraîchit lastSeen
  // toutes les 5 min tant que l'app est au premier plan, et on passe hors
  // ligne quand elle part en arrière-plan (beforeunload ne marche pas sur mobile).
  useEffect(() => {
    if (!user) return;
    // On saute le "je suis en ligne" si on l'a déjà dit il y a moins de 2 min
    // (aller-retour rapide vers WhatsApp, etc.) : moins d'écritures Firestore.
    let lastOnlinePing = 0;
    const ping = (isOnline: boolean) => {
      const now = Date.now();
      if (isOnline && now - lastOnlinePing < 2 * 60 * 1000) return;
      lastOnlinePing = isOnline ? now : 0;
      updateDoc(doc(db, 'users', user.uid), { isOnline, lastSeen: now }).catch(() => {});
    };
    const onVisibility = () => ping(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') ping(true); }, 5 * 60 * 1000);
    return () => { document.removeEventListener('visibilitychange', onVisibility); clearInterval(interval); };
  }, [user]);

  const handleThemeChange = (t: Theme) => {
    setTheme(t);
    localStorage.setItem('urukundo_theme', t);
    if (user) updateDoc(doc(db, 'users', user.uid), { theme: t }).catch(() => {});
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        const userDoc = await getDoc(doc(db, 'users', firebaseUser.uid));
        if (userDoc.exists()) {
          const userData = userDoc.data() as UserProfile;
          setCurrentUser({ ...userData, interests: userData.interests || [], images: userData.images || [] });
          if (userData.lang) setLang(userData.lang);
          if (userData.theme) { setTheme(userData.theme); localStorage.setItem('urukundo_theme', userData.theme); }
          setNeedsSetup(false);
          likesUnsubRef.current?.();
          likesUnsubRef.current = loadLikesCount(firebaseUser.uid);
          registerPush(firebaseUser.uid);
          const userData2 = userDoc.data() as UserProfile;
          updateUserLocation(firebaseUser.uid, userData2.gender);
          // Marquer en ligne
          await updateDoc(doc(db, 'users', firebaseUser.uid), { isOnline: true, lastSeen: Date.now() });
        } else {
          setNeedsSetup(true);
        }
      }
      setAuthLoading(false);
    });
    // Marquer hors ligne quand l'onglet se ferme
    const handleBeforeUnload = async () => {
      if (user) await updateDoc(doc(db, 'users', user.uid), { isOnline: false, lastSeen: Date.now() });
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => { unsub(); window.removeEventListener('beforeunload', handleBeforeUnload); };
  }, []);

  const updateUserLocation = async (userId: string, gender?: string) => {
    try {
      const coords = await getCurrentPosition();
      const updates: Partial<UserProfile> = { lat: coords.lat, lng: coords.lng };
      try {
        const { city, country } = await reverseGeocode(coords.lat, coords.lng);
        updates.location = `${city}, ${country}`;
        updates.country = country;
        updates.locationVerified = true;
      } catch {}
      await updateDoc(doc(db, 'users', userId), updates);
      setCurrentUser(prev => prev ? { ...prev, ...updates } : prev);
      loadProfiles(userId, coords, gender);
    } catch { loadProfiles(userId, null, gender); }
  };

  const loadProfiles = async (userId: string, coords: { lat: number; lng: number } | null, myGender?: string) => {
    try {
      const [allUsers, blockedByMeSnap, blockedMeSnap, sentLikes] = await Promise.all([
        fetchDiscoveryProfiles(),
        getDocs(query(collection(db, 'blocks'), where('blockerId', '==', userId))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'blocks'), where('blockedId', '==', userId))).catch(() => ({ docs: [] } as any)),
        loadLikedIds(userId),
      ]);
      setLikedIds(sentLikes);
      const blockedIds = new Set<string>([
        ...blockedByMeSnap.docs.map((d: any) => d.data().blockedId),
        ...blockedMeSnap.docs.map((d: any) => d.data().blockerId),
      ]);
      let realUsers: UserProfile[] = [];
      allUsers.forEach(data => {
        if (data.id === userId) return;
        if (data.hidden) return;
        if (blockedIds.has(data.id)) return;
        // Inscription jamais terminée (compte créé côté Auth mais le setup du profil a été
        // abandonné avant la fin) : le doc existe mais sans nom -> on ne peut pas l'afficher
        // dans la découverte, ça fait planter la carte (`currentProfile.name[0]`).
        if (!data.name) return;
        let distance: number | undefined;
        if (coords && data.lat && data.lng) distance = calculateDistance(coords.lat, coords.lng, data.lat, data.lng);
        realUsers.push({ ...data, interests: data.interests || [], images: data.images || [], distance });
      });
      const now = Date.now();
      realUsers.sort((a, b) => {
        const aBoost = a.boostedUntil && a.boostedUntil > now ? 1 : 0;
        const bBoost = b.boostedUntil && b.boostedUntil > now ? 1 : 0;
        if (aBoost !== bBoost) return bBoost - aBoost;
        return (a.distance || 9999) - (b.distance || 9999);
      });
      setAllRealUsers(realUsers);
    } catch { setAllRealUsers([]); }
  };

  // Profils près de chez soi en premier, puis le reste de la diaspora.
  // Le filtre par pays (recherche premium) et les préférences de découverte
  // (âge, distance, genre) s'appliquent au-dessus de ce tri.
  useEffect(() => {
    const myGender = currentUser?.gender;
    const settings = currentUser?.settings;
    const settingsGender = settings?.gender === 'hommes' ? 'homme' : settings?.gender === 'femmes' ? 'femme' : settings?.gender === 'tous' ? null : undefined;
    const lookingForGender = settingsGender !== undefined ? settingsGender : (myGender === 'homme' ? 'femme' : myGender === 'femme' ? 'homme' : null);

    // Déjà matché ou déjà liké -> plus besoin de le proposer.
    const matchedIds = new Set(matches.map(m => m.partner.id));
    let filteredReal = allRealUsers.filter(u => !matchedIds.has(u.id) && !likedIds.has(u.id) && !swipedRef.current.has(u.id));
    if (lookingForGender) filteredReal = filteredReal.filter(u => !u.gender || u.gender === lookingForGender);

    if (settings) {
      filteredReal = filteredReal.filter(u => u.age === undefined || (u.age >= settings.ageMin && u.age <= settings.ageMax));
      // Quand on cherche un pays précis, la distance max n'a plus de sens
      // (chercher "Burundi" depuis la Belgique avec 100 km max ne donnait jamais rien).
      if (settings.distance < 500 && !countryFilter) {
        filteredReal = filteredReal.filter(u => u.distance === undefined || u.distance <= settings.distance);
      }
    }

    if (countryFilter) {
      const needle = countryFilter.trim().toLowerCase();
      filteredReal = filteredReal.filter(u => (u.country || u.location || '').toLowerCase().includes(needle));
    }

    setProfiles(filteredReal);
  }, [allRealUsers, countryFilter, currentUser?.gender, currentUser?.settings, matches, likedIds]);

  // Garde ma fiche à jour dans la liste de découverte résumée (api/discovery.ts).
  useEffect(() => {
    if (user && currentUser?.name) syncMyDiscoveryProfile({ ...currentUser, id: user.uid });
  }, [currentUser, user]);

  const handleCountrySearch = (country: string): boolean => {
    if (!currentUser?.isPremium) return false;
    setCountryFilter(country.trim());
    return true;
  };

  const clearCountryFilter = () => setCountryFilter('');

  const loadLikesCount = (userId: string) => {
    const q = query(collection(db, 'likes'), where('toUserId', '==', userId));
    return onSnapshot(q, snapshot => setLikesCount(snapshot.size), () => {});
  };

  const matchDocId = (a: string, b: string) => [a, b].sort().join('_');

  const createMatch = async (myUid: string, partner: UserProfile) => {
    const matchId = matchDocId(myUid, partner.id);
    await setDoc(doc(db, 'matches', matchId), { users: [myUid, partner.id], createdAt: serverTimestamp() }, { merge: true });
    const name = currentUser?.name || (lang === 'fr' ? 'Quelqu\'un' : 'Someone');
    notifyUser(partner.id, lang === 'fr' ? 'Nouveau match ! 🇧🇮' : 'New match! 🇧🇮',
      lang === 'fr' ? `${name} et toi avez matché sur Urukundo` : `You and ${name} matched on Urukundo`);
  };

  // Écoute en temps réel des matchs persistés (survit aux rechargements,
  // et se met à jour tout seul si l'autre personne match pendant que l'app est ouverte).
  useEffect(() => {
    if (!user) { setMatches([]); return; }
    const q = query(collection(db, 'matches'), where('users', 'array-contains', user.uid));
    const unsub = onSnapshot(q, async (snapshot) => {
      const sessions = await Promise.all(snapshot.docs.map(async (d): Promise<ChatSession | null> => {
        const data = d.data() as any;
        const partnerId = (data.users as string[]).find(id => id !== user.uid);
        if (!partnerId) return null;
        // Ce listener se déclenche à chaque message et à chaque "en train d'écrire" :
        // on garde les profils des partenaires en mémoire 5 min au lieu de tous les
        // relire à chaque fois (énorme économie de lectures Firestore).
        let partner: UserProfile | undefined;
        const cached = partnerCache.current.get(partnerId);
        if (cached && Date.now() - cached.at < 5 * 60 * 1000) partner = cached.profile;
        else {
          try {
            const pSnap = await getDoc(doc(db, 'users', partnerId));
            if (pSnap.exists()) {
              partner = { ...(pSnap.data() as UserProfile), id: partnerId };
              partnerCache.current.set(partnerId, { profile: partner, at: Date.now() });
            }
          } catch {}
          if (!partner && cached) partner = cached.profile;
        }
        if (!partner) return null;
        const previewText = data.lastMessageText || (lang === 'fr' ? `C'est un match ! Amahoro ! 🇧🇮` : `It's a match! Amahoro! 🇧🇮`);
        const previewSenderId = data.lastMessageSenderId || partner.id;
        const previewTime = data.lastMessageAt?.toMillis?.() || data.createdAt?.toMillis?.() || Date.now();
        return { id: d.id, partner, messages: [{ id: 'preview', senderId: previewSenderId, text: previewText, timestamp: previewTime }] };
      }));
      const valid = sessions.filter((s): s is ChatSession => s !== null);
      valid.sort((a, b) => (b.messages[0]?.timestamp || 0) - (a.messages[0]?.timestamp || 0));
      setMatches(valid);
    }, () => setMatches([]));
    return () => unsub();
  }, [user, lang]);

  // Écoute globale des appels entrants : marche depuis n'importe quel écran,
  // pas seulement quand la conversation est ouverte.
  useEffect(() => {
    if (!user) { setIncomingCall(null); return; }
    const q = query(collection(db, 'calls'), where('calleeId', '==', user.uid), where('status', '==', 'ringing'));
    const unsub = onSnapshot(q, async (snapshot) => {
      // Un appel resté "ringing" (appelant parti sans raccrocher) ne doit pas
      // resonner des heures plus tard : on ignore ceux de plus d'une minute.
      const d = snapshot.docs.find(c => {
        const created = c.data().createdAt?.toMillis?.();
        return !created || Date.now() - created < 60 * 1000;
      });
      if (!d) { setIncomingCall(null); return; }
      const data = d.data() as any;
      try {
        const callerSnap = await getDoc(doc(db, 'users', data.callerId));
        if (!callerSnap.exists()) return;
        setIncomingCall({ id: d.id, callerId: data.callerId, type: data.type, offer: data.offer, callerProfile: callerSnap.data() as UserProfile });
      } catch {}
    }, () => setIncomingCall(null));
    return () => unsub();
  }, [user]);

  const handleStartCall = async (partner: UserProfile, type: 'audio' | 'video') => {
    if (!user) return;
    const callId = await createCallDoc(user.uid, partner.id, type);
    notifyUser(partner.id, type === 'video' ? '📹 Appel vidéo entrant' : '📞 Appel entrant',
      lang === 'fr' ? `${currentUser?.name || 'Quelqu\'un'} t'appelle sur Urukundo` : `${currentUser?.name || 'Someone'} is calling you on Urukundo`,
      { kind: 'call', callId });
    setActiveCall({ callId, partner, type, role: 'caller' });
  };

  const handleMissedCall = (callId: string, partner: UserProfile) => {
    notifyUser(partner.id, '📞 Appel manqué',
      lang === 'fr' ? `Tu as manqué un appel de ${currentUser?.name || 'quelqu\'un'}` : `You missed a call from ${currentUser?.name || 'someone'}`,
      { kind: 'missed-call', callId });
  };

  // Sonnerie + vibration tant que l'écran d'appel entrant est affiché.
  useEffect(() => {
    if (incomingCall && !activeCall) startRingtone();
    else stopRingtone();
    return () => stopRingtone();
  }, [incomingCall, activeCall]);

  const handleAcceptCall = () => {
    if (!incomingCall) return;
    setActiveCall({ callId: incomingCall.id, partner: incomingCall.callerProfile, type: incomingCall.type, role: 'callee', offer: incomingCall.offer });
    setIncomingCall(null);
  };

  const handleDeclineCall = () => {
    if (!incomingCall) return;
    declineCall(incomingCall.id);
    setIncomingCall(null);
  };

  const handleProfileSetupComplete = async () => {
    if (user) {
      const userDoc = await getDoc(doc(db, 'users', user.uid));
      if (userDoc.exists()) {
        const userData = userDoc.data() as UserProfile;
        setCurrentUser({ ...userData, interests: userData.interests || [], images: userData.images || [] });
        setNeedsSetup(false);
        likesUnsubRef.current?.();
        likesUnsubRef.current = loadLikesCount(user.uid);
        registerPush(user.uid);
        updateUserLocation(user.uid);
      }
    }
  };

  const refillProfiles = (prev: UserProfile[], removedId: string): UserProfile[] =>
    prev.filter(p => p.id !== removedId);

  const canSuperLike = (): boolean => {
    if (!currentUser) return false;
    if (currentUser.isPremium) return true;
    const last = currentUser.lastSuperLikeAt;
    return !last || Date.now() - last > 24 * 60 * 60 * 1000;
  };

  const handleSuperLike = (profile: UserProfile, note?: string) => {
    if (!user || !currentUser) return;
    const now = Date.now();
    const prevSuperLikeAt = currentUser.lastSuperLikeAt;
    setCurrentUser(prev => prev ? { ...prev, lastSuperLikeAt: now } : prev);
    updateDoc(doc(db, 'users', user.uid), { lastSuperLikeAt: now }).catch(() => {});

    setProfiles(prev => refillProfiles(prev, profile.id));
    rememberSwipe(profile.id, true);
    setLastSwipe({ profile, prevSuperLikeAt });

    const alreadyMatched = matches.some(m => m.partner.id === profile.id);
    if (!alreadyMatched) {
      (async () => {
        try {
          const ref = await addDoc(collection(db, 'likes'), { fromUserId: user.uid, toUserId: profile.id, timestamp: serverTimestamp(), type: 'super', ...(note ? { note } : {}) });
          setLastSwipe(prev => prev && prev.profile.id === profile.id ? { ...prev, likeDocId: ref.id } : prev);
          const q = query(collection(db, 'likes'), where('fromUserId', '==', profile.id), where('toUserId', '==', user.uid));
          const snap = await getDocs(q);
          if (!snap.empty) {
            await createMatch(user.uid, profile);
            setMatchCelebration(profile);
            // Un match s'est formé : on ne permet plus d'annuler ce swipe.
            setLastSwipe(prev => prev && prev.profile.id === profile.id ? null : prev);
          }
        } catch {}
      })();
    }
  };

  const handleBoost = (): boolean => {
    if (!user || !currentUser) return false;
    if (currentUser.boostedUntil && currentUser.boostedUntil > Date.now()) return false;
    const last = currentUser.lastBoostAt;
    const allowed = currentUser.isPremium || !last || Date.now() - last > 24 * 60 * 60 * 1000;
    if (!allowed) return false;
    const now = Date.now();
    const boostedUntil = now + 30 * 60 * 1000;
    setCurrentUser(prev => prev ? { ...prev, lastBoostAt: now, boostedUntil } : prev);
    updateDoc(doc(db, 'users', user.uid), { lastBoostAt: now, boostedUntil }).catch(() => {});
    return true;
  };

  const rememberSwipe = (id: string, liked: boolean) => {
    swipedRef.current.add(id);
    if (liked && user) {
      likedIds.add(id); // même Set que l'état : pas de recalcul de la pile
      saveLikedIds(user.uid, likedIds);
    }
  };

  const handleLike = (profile: UserProfile) => {
    setProfiles(prev => refillProfiles(prev, profile.id));
    rememberSwipe(profile.id, true);
    setLastSwipe({ profile });
    if (!user) return;
    const alreadyMatched = matches.some(m => m.partner.id === profile.id);
    if (alreadyMatched) return;
    (async () => {
      try {
        const ref = await addDoc(collection(db, 'likes'), { fromUserId: user.uid, toUserId: profile.id, timestamp: serverTimestamp() });
        setLastSwipe(prev => prev && prev.profile.id === profile.id ? { ...prev, likeDocId: ref.id } : prev);
        // Match réel seulement si cette personne t'a déjà liké en retour.
        const q = query(collection(db, 'likes'), where('fromUserId', '==', profile.id), where('toUserId', '==', user.uid));
        const snap = await getDocs(q);
        if (!snap.empty) {
          await createMatch(user.uid, profile);
          setMatchCelebration(profile);
          // Un match s'est formé : on ne permet plus d'annuler ce swipe.
          setLastSwipe(prev => prev && prev.profile.id === profile.id ? null : prev);
        }
      } catch {}
    })();
  };

  const handleDislike = (profileId: string) => {
    const profile = profiles.find(p => p.id === profileId);
    if (profile) setLastSwipe({ profile });
    rememberSwipe(profileId, false);
    setProfiles(prev => prev.filter(p => p.id !== profileId));
  };

  // Annule le dernier swipe (façon "Rewind" de Tinder) : remet le profil en
  // tête de liste et, si c'était un like/super like, retire le like côté
  // Firestore pour que l'autre personne ne le voie plus comme "qui t'a aimé".
  const handleUndo = () => {
    if (!lastSwipe) return;
    const { profile, likeDocId, prevSuperLikeAt } = lastSwipe;
    setProfiles(prev => [profile, ...prev]);
    swipedRef.current.delete(profile.id);
    if (user && likedIds.delete(profile.id)) saveLikedIds(user.uid, likedIds);
    if (likeDocId) deleteDoc(doc(db, 'likes', likeDocId)).catch(() => {});
    if (prevSuperLikeAt !== undefined && user) {
      setCurrentUser(prev => prev ? { ...prev, lastSuperLikeAt: prevSuperLikeAt } : prev);
      updateDoc(doc(db, 'users', user.uid), { lastSuperLikeAt: prevSuperLikeAt }).catch(() => {});
    }
    setLastSwipe(null);
  };

  // Recharge la liste depuis le serveur (nouveaux inscrits), distinct du
  // "annuler le dernier swipe" ci-dessus.
  // Pas d'attente GPS ici (jusqu'à 15 s sans rien à l'écran) : la position
  // connue suffit, elle est déjà remise à jour à l'ouverture de l'appli.
  const handleRefresh = async () => {
    if (!user) return;
    swipedRef.current = new Set();
    const coords = currentUser?.lat && currentUser?.lng ? { lat: currentUser.lat, lng: currentUser.lng } : null;
    await loadProfiles(user.uid, coords);
  };

  const handleBlock = async (profile: UserProfile) => {
    setProfiles(prev => prev.filter(p => p.id !== profile.id));
    setAllRealUsers(prev => prev.filter(p => p.id !== profile.id));
    if (currentScreen === AppScreen.CHAT) { setActiveChat(null); setCurrentScreen(AppScreen.MESSAGES); }
    if (!user) return;
    try {
      await setDoc(doc(db, 'blocks', `${user.uid}_${profile.id}`), { blockerId: user.uid, blockedId: profile.id, timestamp: serverTimestamp() });
      await deleteDoc(doc(db, 'matches', matchDocId(user.uid, profile.id)));
    } catch {}
  };

  // Retire le match sans bloquer ni signaler : contrairement à handleBlock,
  // la personne reste visible en découverte et on peut re-matcher plus tard.
  const handleUnmatch = async (profile: UserProfile) => {
    if (currentScreen === AppScreen.CHAT) { setActiveChat(null); setCurrentScreen(AppScreen.MESSAGES); }
    if (!user) return;
    try { await deleteDoc(doc(db, 'matches', matchDocId(user.uid, profile.id))); } catch {}
  };

  const handleReport = async (profile: UserProfile, reason: string) => {
    if (!user) return;
    try {
      await addDoc(collection(db, 'reports'), { reporterId: user.uid, reportedId: profile.id, reason, timestamp: serverTimestamp() });
    } catch {}
  };
  const openChat = (session: ChatSession) => { setActiveChat(session); setCurrentScreen(AppScreen.CHAT); };
  const handleMatch = async (partner: UserProfile) => {
    if (user) await createMatch(user.uid, partner).catch(() => {});
    setMatchCelebration(partner);
    setCurrentScreen(AppScreen.MESSAGES);
    setLikesCount(prev => Math.max(0, prev - 1));
  };

  const handleSignOut = async () => {
    if (user) {
      await updateDoc(doc(db, 'users', user.uid), { isOnline: false, lastSeen: Date.now() });
    }
    likesUnsubRef.current?.();
    likesUnsubRef.current = null;
    await signOut(auth);
    setUser(null); setCurrentUser(null); setProfiles([]); setMatches([]);
    setShowFeedback(false);
  };

  const handleAcceptLegal = () => { localStorage.setItem('urukundo_legal_accepted', 'true'); setHasAcceptedLegal(true); };

  let content: React.ReactNode;

  if (authLoading) {
    content = (
      <div className="flex items-center justify-center h-full bg-white">
        <div className="text-center"><div className="text-4xl mb-3">🇧🇮</div><div className="text-red-500 font-bold text-xl">URUKUNDO</div><div className="text-gray-400 text-sm mt-2">{lang === 'fr' ? 'Chargement...' : 'Loading...'}</div></div>
      </div>
    );
  } else if (!hasAcceptedLegal) {
    content = <LegalScreen onAccept={handleAcceptLegal} />;
  } else if (!user) {
    content = <LoginScreen lang={lang} onLangSelect={handleLangSelect} />;
  } else if (needsSetup) {
    content = <SetupScreen userId={user.uid} displayName={user.displayName || ''} photoURL={user.photoURL || ''} onComplete={handleProfileSetupComplete} lang={lang} />;
  } else {
    content = (
    <div className="flex flex-col h-full max-w-md mx-auto bg-white shadow-2xl relative overflow-hidden border-x border-gray-100">
      {showFeedback && user && (
        <FeedbackScreen userId={user.uid} lang={lang} onConfirm={handleSignOut} onCancel={() => setShowFeedback(false)} />
      )}

      {incomingCall && !activeCall && (
        <div className="absolute inset-0 z-[80] bg-gray-900/95 flex flex-col items-center justify-center gap-4 text-white">
          {incomingCall.callerProfile.images?.[0] ? (
            <img src={cloudinaryUrl(incomingCall.callerProfile.images[0], 300, 300)} className="w-32 h-32 rounded-full object-cover shadow-xl" alt={incomingCall.callerProfile.name} />
          ) : (
            <div className="w-32 h-32 rounded-full bg-gradient-to-br from-red-400 to-green-400 flex items-center justify-center text-4xl font-bold">
              {incomingCall.callerProfile.name?.[0] || '?'}
            </div>
          )}
          <h2 className="text-2xl font-bold">{incomingCall.callerProfile.name}</h2>
          <p className="text-gray-300 text-sm">
            {incomingCall.type === 'video'
              ? (lang === 'fr' ? 'Appel vidéo entrant...' : 'Incoming video call...')
              : (lang === 'fr' ? 'Appel entrant...' : 'Incoming call...')}
          </p>
          <div className="flex items-center gap-10 mt-6">
            <button onClick={handleDeclineCall} className="w-16 h-16 rounded-full bg-red-500 flex items-center justify-center text-2xl shadow-lg active:scale-90 transition-transform">
              <i className="fa-solid fa-phone-slash"></i>
            </button>
            <button onClick={handleAcceptCall} className="w-16 h-16 rounded-full bg-green-500 flex items-center justify-center text-2xl shadow-lg active:scale-90 transition-transform">
              <i className="fa-solid fa-phone"></i>
            </button>
          </div>
        </div>
      )}

      {matchCelebration && user && (
        <div className="absolute inset-0 z-[70] bg-gradient-to-b from-red-600/95 to-green-700/95 flex flex-col items-center justify-center gap-6 text-white p-8 text-center">
          <h2 className="text-4xl font-black italic tracking-tight" style={{ fontFamily: 'cursive' }}>
            {lang === 'fr' ? "C'est un match !" : "It's a match!"}
          </h2>
          <p className="text-white/80 text-sm">
            {lang === 'fr' ? `Toi et ${matchCelebration.name} vous êtes plu mutuellement 🇧🇮` : `You and ${matchCelebration.name} liked each other 🇧🇮`}
          </p>
          <div className="flex items-center -space-x-6">
            {[currentUser, matchCelebration].map((p, i) => (
              p?.images?.[0] ? (
                <img key={i} src={cloudinaryUrl(p.images[0], 300, 300)} alt={p.name}
                  className={`w-32 h-32 rounded-full object-cover border-4 border-white shadow-xl ${i === 0 ? '-rotate-6' : 'rotate-6'}`} />
              ) : (
                <div key={i} className={`w-32 h-32 rounded-full border-4 border-white bg-white/20 flex items-center justify-center text-4xl font-bold ${i === 0 ? '-rotate-6' : 'rotate-6'}`}>
                  {p?.name?.[0] || '?'}
                </div>
              )
            ))}
          </div>
          <button
            onClick={() => {
              const partner = matchCelebration;
              setMatchCelebration(null);
              openChat({ id: matchDocId(user.uid, partner.id), partner, messages: [] });
            }}
            className="w-full max-w-xs py-4 bg-white text-red-600 rounded-full font-bold shadow-lg">
            <i className="fa-solid fa-comment mr-2"></i>{lang === 'fr' ? 'Envoyer un message' : 'Send a message'}
          </button>
          <button onClick={() => setMatchCelebration(null)} className="text-white/80 text-sm font-medium">
            {lang === 'fr' ? 'Continuer à swiper' : 'Keep swiping'}
          </button>
        </div>
      )}

      {activeCall && user && (
        <CallScreen
          callId={activeCall.callId}
          currentUserId={user.uid}
          partner={activeCall.partner}
          type={activeCall.type}
          role={activeCall.role}
          offer={activeCall.offer}
          lang={lang}
          onEnd={() => setActiveCall(null)}
          onMissed={() => handleMissedCall(activeCall.callId, activeCall.partner)}
        />
      )}

      {/* Sur Android : recruter des testeurs Play Store plutôt que proposer la PWA. */}
      {isAndroid() ? (!isInPlayApp() && <PlayTesterBanner lang={lang} />) : <InstallBanner lang={lang} />}
      <header className="px-6 py-4 flex justify-between items-center bg-white border-b border-gray-100 z-10 flex-shrink-0">
        <h1 className="text-2xl font-black tracking-tighter" style={{ color: '#ce1126' }}>
          URUKUNDO <span className="text-gray-300 font-light">| 🇧🇮</span>
        </h1>
        <div className="flex gap-1">
          <button onClick={() => handleLangSelect('fr')} className={`px-2 py-1 rounded-lg text-xs font-medium ${lang === 'fr' ? 'bg-red-500 text-white' : 'text-gray-400'}`}>FR</button>
          <button onClick={() => handleLangSelect('en')} className={`px-2 py-1 rounded-lg text-xs font-medium ${lang === 'en' ? 'bg-red-500 text-white' : 'text-gray-400'}`}>EN</button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto relative bg-gray-50/50">
        {currentScreen === AppScreen.DISCOVERY && (
          <DiscoveryScreen
            profiles={profiles}
            onLike={handleLike}
            onDislike={handleDislike}
            onUndo={handleUndo}
            canUndo={!!lastSwipe}
            onRefresh={handleRefresh}
            lang={lang}
            isPremium={!!currentUser?.isPremium}
            countryFilter={countryFilter}
            onCountrySearch={handleCountrySearch}
            onClearCountryFilter={clearCountryFilter}
            onReport={handleReport}
            onBlock={handleBlock}
            canSuperLike={canSuperLike}
            onSuperLike={handleSuperLike}
            boostActive={!!(currentUser?.boostedUntil && currentUser.boostedUntil > Date.now())}
            onBoost={handleBoost}
            me={currentUser}
            onOpenSearch={() => setShowSearch(true)}
          />
        )}
        {currentScreen === AppScreen.LIKES && user && currentUser && <LikesScreen currentUserId={user.uid} currentUserName={currentUser.name} onMatch={handleMatch} />}
        {currentScreen === AppScreen.MESSAGES && <MessagesScreen matches={matches} onSelectChat={openChat} currentUserId={user?.uid} lang={lang} onOpenSearch={() => setShowSearch(true)} />}
        {currentScreen === AppScreen.PROFILE && currentUser && <ProfileScreen user={currentUser} setUser={setCurrentUser} onSignOut={() => setShowFeedback(true)} matches={matches} lang={lang} />}
        {currentScreen === AppScreen.CHAT && activeChat && user && <ChatDetailScreen session={activeChat} currentUserId={user.uid} onBack={() => setCurrentScreen(AppScreen.MESSAGES)} lang={lang} onReport={handleReport} onBlock={handleBlock} onUnmatch={handleUnmatch} onStartCall={handleStartCall} me={currentUser} />}
      </main>

      {showSearch && (() => {
        // Les matchs en plus de la découverte, au cas où un partenaire n'y serait plus.
        const byId = new Map<string, UserProfile>();
        allRealUsers.forEach(u => byId.set(u.id, u));
        matches.forEach(m => { if (!byId.has(m.partner.id)) byId.set(m.partner.id, m.partner); });
        return (
          <ProfileSearchModal
            people={[...byId.values()]}
            likedIds={likedIds}
            matchedIds={new Set(matches.map(m => m.partner.id))}
            lang={lang}
            onClose={() => setShowSearch(false)}
            onLike={(p) => handleLike(p)}
            onOpenChat={(id) => { const m = matches.find(x => x.partner.id === id); if (m) { setShowSearch(false); openChat(m); } }}
          />
        );
      })()}

      {currentScreen !== AppScreen.CHAT && <BottomNav currentScreen={currentScreen} onNavigate={setCurrentScreen} matches={matches} likesCount={likesCount} />}
    </div>
    );
  }

  return (
    <>
      {content}
      <ThemeToggle theme={theme} onChange={handleThemeChange} />
    </>
  );
};

export default App;
