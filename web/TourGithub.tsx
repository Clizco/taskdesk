// The tour's optional GitHub step (first start, after the model): the same device-code sign-in as the setup
// checklist's GitHub item (`POST /api/github/login`, a terminal in the card), so agents can clone, push and open pull
// requests as the person. Skippable: "Skip for now" marks the item Later on the checklist. A working `gh` login ticks
// the item by itself (the checklist's own check, server/routes/setup.ts); the step checks again every 3 s.
import { useEffect, useState } from 'react';
import { api } from './api.ts';
import { I } from './icons.tsx';
import { StarTick } from './StarPrompt.tsx';
import { TerminalPane, type TermSpec } from './Terminal.tsx';

/** `onKeys`: true while the terminal has the keys (the tour's own keys rest). `onLogin`: the GitHub login once known. */
export function ConnectGithub({ onKeys, onLogin }: { onKeys: (on: boolean) => void; onLogin: (login: string | null) => void }) {
  const [login, setLogin] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [term, setTerm] = useState<TermSpec | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [star, setStar] = useState(true);

  useEffect(() => onKeys(!!term && !login), [term, login, onKeys]);
  useEffect(() => onLogin(login), [login, onLogin]);

  // The checklist's GitHub item: done (and its detail, the login) once `gh` is signed in.
  useEffect(() => {
    const look = () =>
      api
        .setupItems()
        .then((c) => {
          const gh = c.items.find((i) => i.id === 'github');
          setLogin(gh?.state === 'done' ? gh.detail || 'Signed in' : null);
          setChecked(true);
        })
        .catch(() => setChecked(true));
    look();
    const t = setInterval(look, 3000);
    return () => clearInterval(t);
  }, []);

  // G signs in, like the button (the tour's own keys still go to Back, Skip and Continue).
  useEffect(() => {
    if (term || login || !checked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'g' || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      e.preventDefault();
      signIn();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const signIn = () => {
    setNote(null);
    setTerm({ id: '', label: 'GitHub: sign in' });
    api
      .githubLogin(star)
      .then((r) => setTerm({ id: r.terminalId, label: 'GitHub: sign in' }))
      .catch((e) => {
        setTerm(null);
        setNote((e as Error).message);
      });
  };

  if (!checked) return <p className="muted">Checking…</p>;
  if (login)
    return (
      <ul className="tour-checks">
        <li className="tour-check ok">
          <span className="tour-check-mark">
            <I.check />
          </span>
          <span className="tour-check-text">
            <b>GitHub</b>
            <span>{login}</span>
          </span>
        </li>
      </ul>
    );
  return (
    <div className="tm-step">
      {!term ? (
        <div className="tm-row">
          <span className="tm-note">A terminal opens here and github.com/login/device in your browser. Press Enter in the terminal, then type the code it shows on that page. No token to copy.</span>
          <button type="button" className="btn primary" onClick={signIn} title="Sign in to GitHub (G)">
            Sign in to GitHub <kbd>G</kbd>
          </button>
        </div>
      ) : (
        <div className="tm-term">
          <TerminalPane spec={term} onClose={() => setTerm(null)} />
        </div>
      )}
      {!term && <StarTick on={star} onChange={setStar} />}
      {term && <p className="tm-note">The tick shows here once you are signed in. Not now? Skip it; it stays on the setup checklist.</p>}
      {note && <p className="tm-note">{note}</p>}
    </div>
  );
}
