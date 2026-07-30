import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { useProjectStore } from './stores/projectStore';
import { useSettingsStore } from './stores/settingsStore';

// 启动即加载持久化状态（项目列表 + 适配器设置）
void useSettingsStore.getState().load();
void useProjectStore.getState().refreshList();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
