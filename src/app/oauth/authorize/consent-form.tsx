'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface ConsentFormProps {
  clientId: string;
  redirectUri: string;
  responseType: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  scope: string;
  userId: string;
}

/**
 * Kirim persetujuan ke /api/oauth/authorize.
 * Pakai response_mode=json supaya browser bisa menampilkan kode tanpa
 * mengikuti redirect ke origin client.
 */
export default function ConsentForm(props: ConsentFormProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const submit = async (allow: boolean) => {
    setLoading(true);
    setError('');

    const body: Record<string, string> = {
      client_id: props.clientId,
      redirect_uri: props.redirectUri,
      response_type: props.responseType,
      code_challenge: props.codeChallenge,
      code_challenge_method: props.codeChallengeMethod,
      scope: props.scope,
      userId: props.userId,
      response_mode: 'json',
      approve: allow ? 'true' : 'false',
    };
    if (props.state) body.state = props.state;

    try {
      const response = await fetch('/api/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error_description || data.error || 'Otorisasi gagal.');
        setLoading(false);
        return;
      }

      if (!allow) {
        router.push('/dashboard');
        return;
      }
      // Redirect ke client dengan authorization code.
      window.location.href = data.redirect_uri;
    } catch {
      setError('Terjadi kesalahan saat mengirim persetujuan.');
      setLoading(false);
    }
  };

  return (
    <div className="pt-2 space-y-3">
      {error && (
        <p className="text-sm text-error bg-error-container rounded-lg px-3 py-2">
          {error}
        </p>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => submit(true)}
          disabled={loading}
          className="flex-1 bg-primary text-on-primary py-2.5 rounded-xl text-sm font-bold hover:bg-primary-container transition-all active:scale-[0.98] disabled:opacity-60"
        >
          {loading ? 'Memproses...' : 'Izinkan'}
        </button>
        <button
          type="button"
          onClick={() => submit(false)}
          disabled={loading}
          className="flex-1 bg-surface border border-outline-variant text-on-surface py-2.5 rounded-xl text-sm font-bold hover:bg-surface-container transition-all active:scale-[0.98] disabled:opacity-60"
        >
          Tolak
        </button>
      </div>
      <p className="text-xs text-on-surface-variant text-center">
        Anda bisa mencabut akses ini kapan saja dengan menghapus token.
      </p>
    </div>
  );
}
