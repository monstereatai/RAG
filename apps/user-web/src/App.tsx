import { useState, useEffect } from 'react';
import UploadPage from './components/UploadPage';
import ChatPage from './components/ChatPage';
import CollaborationPage from './components/CollaborationPage';
import CommerceMetricsPage from './components/CommerceMetricsPage';
import CommerceReceiptPage from './components/CommerceReceiptPage';
import { commerceMetricsLink, commerceReceiptLink, type MetricsRoute, type ReceiptRoute } from './components/commerceLinks';
import { operationsLink } from './components/operationsLinks';
import DebugPanel from './components/DebugPanel';
import Login from './components/Login';
import { clearAuthTokens, getProfile, logout } from './api';
import type { UserInfo } from './types';
import './App.css';

type Tab = 'chat' | 'collaboration' | 'upload' | 'debug';

function App() {
  const [receiptRoute, setReceiptRoute] = useState<ReceiptRoute | undefined>(() => {
    const matched = commerceReceiptLink.exec(`/${window.location.search}`);
    return matched ? { projectId: matched[1], approvalId: matched[2] } : undefined;
  });
  const [metricsRoute, setMetricsRoute] = useState<MetricsRoute | undefined>(() => commerceMetricsLink(`/${window.location.search}`));
  const [operationsRoute] = useState(() => operationsLink(`/${window.location.search}`));
  const [tab, setTab] = useState<Tab>(receiptRoute || metricsRoute || operationsRoute ? 'collaboration' : 'chat');
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'));
  const [user, setUser] = useState<UserInfo | null>(null);

  useEffect(() => {
    if (token) {
      getProfile()
        .then((profile) => {
          setUser(profile);
        })
        .catch(() => {
          handleLogout();
        });
    } else {
      setUser(null);
    }
  }, [token]);

  const handleLoginSuccess = (newToken: string) => {
    setToken(newToken);
  };

  const handleLogout = () => {
    void logout().catch(() => undefined);
    clearAuthTokens();
    localStorage.removeItem('chatThreadId');
    setToken(null);
    setUser(null);
  };

  useEffect(() => {
    const onForcedLogout = () => {
      clearAuthTokens();
      localStorage.removeItem('chatThreadId');
      setToken(null);
      setUser(null);
    };
    window.addEventListener('auth:logout', onForcedLogout);
    return () => window.removeEventListener('auth:logout', onForcedLogout);
  }, []);

  if (!token) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div className="app">
      <header className="app-header">
        <h1>RAG 知识库</h1>
        <nav className="tabs">
          <button
            id="tab-chat"
            className={tab === 'chat' ? 'active' : ''}
            onClick={() => setTab('chat')}
          >
            💬 对话
          </button>
          <button
            id="tab-collaboration"
            className={tab === 'collaboration' ? 'active' : ''}
            onClick={() => setTab('collaboration')}
          >
            企业协作
          </button>
          <button
            id="tab-upload"
            className={tab === 'upload' ? 'active' : ''}
            onClick={() => setTab('upload')}
          >
            📂 文档管理
          </button>
          <button
            id="tab-debug"
            className={tab === 'debug' ? 'active' : ''}
            onClick={() => setTab('debug')}
          >
            🔬 Debug
          </button>
        </nav>
        {user && (
          <div className="user-profile">
            <span className={`user-badge ${user.role === 'admin' ? 'user-badge-admin' : ''}`}>
              {user.role === 'admin' ? '👑' : '👤'} {user.username} ({user.role})
            </span>
            <button className="logout-btn" onClick={handleLogout}>
              注销
            </button>
          </div>
        )}
      </header>
      <main className="app-main">
        {tab === 'chat' && <ChatPage />}
        {tab === 'collaboration' && (user ? receiptRoute
          ? <CommerceReceiptPage {...receiptRoute} onBack={() => setReceiptRoute(undefined)} />
          : metricsRoute ? <CommerceMetricsPage {...metricsRoute} onBack={() => setMetricsRoute(undefined)} />
          : <CollaborationPage key={user.userId} userId={user.userId} operationsRoute={operationsRoute} /> : <p role="status">正在加载账户…</p>)}
        {tab === 'upload' && <UploadPage />}
        {tab === 'debug' && <DebugPanel />}
      </main>
    </div>
  );
}

export default App;
