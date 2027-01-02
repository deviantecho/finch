'use client';

export default function WorkspaceError({ retry }: { retry: () => void }) {
  return <main className="loading-screen" role="alert">
    <span className="finch-mark" aria-hidden="true" />
    <h1>Finch couldn’t display this page</h1>
    <p>Reopen your workspace and check the last change before trying it again.</p>
    <button className="btn btn-primary" onClick={retry}>Reopen workspace</button>
    <button className="btn btn-ghost" onClick={() => location.reload()}>Reload Finch</button>
  </main>;
}
