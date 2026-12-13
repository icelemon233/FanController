import { createRoot } from 'react-dom/client';
import 'antd/dist/reset.css';
import version from '../version.json' with { type: 'json' };
import App from './app/App.tsx';
import './styles/fans.css';
import './cinna/hub.css';
import './styles/instruments.css';
import './styles/overview.css';

document.documentElement.dataset.appVersion = version.version;

const root = document.getElementById('root');
if (!root) throw new Error('缺少应用界面入口。');
createRoot(root).render(<App />);
