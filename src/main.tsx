import { createRoot } from 'react-dom/client';
import 'antd/dist/reset.css';
import version from '../version.json' with { type: 'json' };
import App from './app/App.tsx';
import './styles/fans.css';

document.documentElement.dataset.appVersion = version.version;

const root = document.getElementById('root');
if (!root) throw new Error('缺少应用界面入口。');
createRoot(root).render(<App />);
