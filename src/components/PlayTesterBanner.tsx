import React, { useState } from 'react';

// Recrutement de testeurs Android pour le test fermé Google Play
// (il en faut 12 pendant 14 jours). Visible seulement sur Android, hors de
// l'app Play Store elle-même.
const GROUP_URL = 'https://groups.google.com/g/testeurs-urukundo';
const OPTIN_URL = 'https://play.google.com/apps/testing/com.urukundoapp.app';
const DISMISS_KEY = 'urukundo_tester_dismissed_at';
const DONE_KEY = 'urukundo_tester_done';
const DISMISS_MS = 3 * 24 * 60 * 60 * 1000;

const T = {
  fr: {
    title: '🚀 Aide Urukundo à arriver sur le Play Store',
    subtitle: 'Deviens testeur : 2 minutes, gratuit',
    cta: 'Je veux aider',
    later: 'Plus tard',
    modalTitle: 'Devenir testeur Android',
    intro: 'Google exige 12 testeurs pendant 14 jours avant de publier Urukundo sur le Play Store. Ton aide compte énormément ❤️',
    step1: 'Rejoins le groupe des testeurs (bouton « Rejoindre le groupe »)',
    step1Btn: '1. Rejoindre le groupe',
    step2: 'Puis appuie sur « Devenir testeur » et installe Urukundo depuis le Play Store',
    step2Btn: '2. Devenir testeur',
    note: 'Fais-le sur ce téléphone, avec le compte Google de ton Play Store. Garde l\'app installée au moins 14 jours.',
    done: 'C\'est fait, merci !',
    close: 'Fermer',
  },
  en: {
    title: '🚀 Help Urukundo get on the Play Store',
    subtitle: 'Become a tester: 2 minutes, free',
    cta: 'I want to help',
    later: 'Later',
    modalTitle: 'Become an Android tester',
    intro: 'Google requires 12 testers for 14 days before Urukundo can be published on the Play Store. Your help means a lot ❤️',
    step1: 'Join the testers group ("Join group" button)',
    step1Btn: '1. Join the group',
    step2: 'Then tap "Become a tester" and install Urukundo from the Play Store',
    step2Btn: '2. Become a tester',
    note: 'Do it on this phone, with your Play Store Google account. Keep the app installed for at least 14 days.',
    done: 'Done, thanks!',
    close: 'Close',
  },
};

const isHidden = () => {
  try {
    if (localStorage.getItem(DONE_KEY)) return true;
    return Date.now() - Number(localStorage.getItem(DISMISS_KEY) || 0) < DISMISS_MS;
  } catch { return false; }
};

const PlayTesterBanner: React.FC<{ lang: 'fr' | 'en' }> = ({ lang }) => {
  const [hidden, setHidden] = useState(isHidden);
  const [open, setOpen] = useState(false);
  const t = T[lang];
  if (hidden) return null;

  const later = () => {
    setHidden(true); setOpen(false);
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
  };
  const done = () => {
    setHidden(true); setOpen(false);
    try { localStorage.setItem(DONE_KEY, '1'); } catch {}
  };

  if (open) return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-end justify-center p-4" onClick={() => setOpen(false)}>
      <div className="bg-white rounded-3xl p-6 w-full max-w-sm space-y-4" onClick={e => e.stopPropagation()}>
        <h3 className="font-bold text-gray-800 text-lg text-center">{t.modalTitle}</h3>
        <p className="text-sm text-gray-600 text-center">{t.intro}</p>
        <div className="space-y-2">
          <p className="text-xs text-gray-500">{t.step1}</p>
          <a href={GROUP_URL} target="_blank" rel="noopener noreferrer"
            className="block w-full py-3 bg-gray-800 text-white rounded-2xl font-bold text-center">{t.step1Btn}</a>
        </div>
        <div className="space-y-2">
          <p className="text-xs text-gray-500">{t.step2}</p>
          <a href={OPTIN_URL} target="_blank" rel="noopener noreferrer"
            className="block w-full py-3 bg-red-500 text-white rounded-2xl font-bold text-center">{t.step2Btn}</a>
        </div>
        <p className="text-xs text-gray-400 text-center">{t.note}</p>
        <div className="flex gap-2">
          <button onClick={() => setOpen(false)} className="flex-1 py-2 text-gray-500 rounded-2xl text-sm">{t.close}</button>
          <button onClick={done} className="flex-1 py-2 bg-green-500 text-white rounded-2xl text-sm font-bold">{t.done}</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="fixed bottom-20 left-4 right-4 z-40 max-w-md mx-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-gray-100 p-4 flex items-center gap-3">
        <img src="/icon-192.png" className="w-12 h-12 rounded-xl flex-shrink-0" alt="Urukundo" />
        <div className="flex-1 min-w-0">
          <p className="font-bold text-gray-800 text-sm">{t.title}</p>
          <p className="text-xs text-gray-400">{t.subtitle}</p>
        </div>
        <div className="flex flex-col gap-1 flex-shrink-0">
          <button onClick={() => setOpen(true)}
            className="px-3 py-1.5 bg-red-500 text-white rounded-xl text-xs font-bold whitespace-nowrap active:scale-95 transition-all">
            {t.cta}
          </button>
          <button onClick={later} className="px-3 py-1 text-gray-400 rounded-xl text-xs whitespace-nowrap">{t.later}</button>
        </div>
      </div>
    </div>
  );
};

export default PlayTesterBanner;
