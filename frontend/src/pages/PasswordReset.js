import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { useAuth } from '../context/AuthContext';
import { LINK_UNCHECKED, MIN_PASSWORD, NO_CONNECTION, NO_LINK, openRecovery, requestReset, setNewPassword, takeRecoveryLink } from '../services/passwordReset';

// Taken once, as the app loads, so the tokens leave the address bar before anything renders.
let fromLink = typeof window === 'undefined' ? null : takeRecoveryLink(window.location, window.history);
let opening = null; // shared by StrictMode's double effect

const input = 'block w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-secondary focus:border-transparent';
const button = 'w-full py-3 px-4 rounded-lg shadow-lg text-lg font-semibold text-white bg-gradient-to-r from-secondary to-secondary-dark disabled:opacity-50 disabled:cursor-not-allowed';
const link = 'block text-center text-sm font-semibold text-gray-600 hover:text-secondary';

const Card = ({ title, children }) => (
  <div className="min-h-screen bg-gradient-to-br from-primary to-secondary flex items-center justify-center py-12 px-4">
    <div className="max-w-md w-full bg-white rounded-2xl shadow-2xl p-8 space-y-6">
      <h1 className="text-2xl font-bold text-primary text-center">{title}</h1>
      {children}
    </div>
  </div>
);

const Field = ({ id, label, ...props }) => (
  <div>
    <label htmlFor={id} className="block text-sm font-semibold text-gray-700 mb-2">{label}</label>
    <input id={id} className={input} required {...props} />
  </div>
);

export const ForgotPassword = () => {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setResult(null);
    try {
      setResult(await requestReset(email, window.location.origin));
    } catch {
      setResult({ ok: false, message: NO_CONNECTION });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card title="Forgot password">
      {result && <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-gray-700' : 'text-red-700'}>{result.message}</p>}
      {!result?.ok && (
        <form onSubmit={submit} className="space-y-6">
          <Field id="email" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button type="submit" disabled={loading} className={button}>{loading ? 'Sending...' : 'Send reset link'}</button>
        </form>
      )}
      <Link to="/admin/login" className={link}>Back to sign in</Link>
    </Card>
  );
};

export const ResetPassword = ({ recovery = fromLink }) => {
  const [state, setState] = useState(() => (recovery?.tokens ? { checking: true } : { error: recovery?.error || NO_LINK }));
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const { logout } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!recovery?.tokens) return undefined;
    let live = true;
    opening = opening || openRecovery(recovery.tokens).catch(() => ({ error: LINK_UNCHECKED }));
    opening.then((r) => live && setState(r));
    return () => { live = false; };
  }, [recovery]);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage('');
    try {
      const result = await setNewPassword(state.client, password, repeat);
      if (result.ok) {
        fromLink = null;
        opening = null;
        await logout(); // also drops any admin session stored in this browser
        toast[result.warning ? 'warn' : 'success'](result.message);
        navigate('/admin/login', { replace: true });
      } else if (result.expired) {
        setState({ error: result.message });
      } else {
        setMessage(result.message);
      }
    } catch {
      setMessage(NO_CONNECTION);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card title="Set a new password">
      {state.checking && <p role="status" className="text-gray-700 text-center">Checking your reset link...</p>}
      {state.error && (
        <>
          <p role="alert" className="text-gray-700">{state.error}</p>
          <Link to="/admin/forgot-password" className={link}>Ask for a new reset link</Link>
        </>
      )}
      {state.client && (
        <form onSubmit={submit} className="space-y-6">
          {message && <p role="alert" className="text-red-700">{message}</p>}
          <Field id="new-password" label={`New password (at least ${MIN_PASSWORD} characters)`} type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={password} onChange={(e) => setPassword(e.target.value)} />
          <Field id="repeat-password" label="Repeat new password" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          <button type="submit" disabled={loading} className={button}>{loading ? 'Saving...' : 'Save new password'}</button>
        </form>
      )}
      <Link to="/admin/login" className={link}>Back to sign in</Link>
    </Card>
  );
};
