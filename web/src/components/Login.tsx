const ERRORS: Record<string, string> = {
  access_denied: 'Spotify sign-in was cancelled.',
  state_mismatch: 'That sign-in link expired. Try again.',
  not_allowed: "This Spotify account isn't on this Clotho's guest list.",
  spotify_error: "Spotify didn't accept the sign-in. If this app is in Development Mode, your account must be added under User Management in the Spotify dashboard.",
};

export function Login() {
  const params = new URLSearchParams(window.location.search);
  const error = params.get('login_error');
  return (
    <div className="login">
      <span className="eyebrow">Music exploration, one thread at a time</span>
      <h1 className="poster-title">CLOTHO</h1>
      <div className="login-art" aria-hidden="true">
        {['#E4007C', '#2747FF', '#C94F00', '#00777A', '#B3261E', '#111111'].map((c) => (
          <span key={c} style={{ background: c }} />
        ))}
      </div>
      <p style={{ fontSize: 17, maxWidth: 440 }}>
        Tell Clotho what you want to hear. It plays a first round on your Spotify, you tap what you like, and it spins threads that go deeper
        into exactly that.
      </p>
      {error && (
        <p className="error-text" role="alert">
          {ERRORS[error] ?? `Sign-in failed (${error}).`}
        </p>
      )}
      <a className="btn btn-primary btn-big" href="/auth/login" style={{ alignSelf: 'flex-start', padding: '0 28px' }}>
        Sign in with Spotify
      </a>
      <span className="tiny">Needs Spotify Premium for playback control.</span>
    </div>
  );
}
