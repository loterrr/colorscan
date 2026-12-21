import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { ColorScanApp } from './ui/app';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing #app root element');
}

const app = new ColorScanApp(root);

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    app.notifyUpdateReady();
  },
  onOfflineReady() {
    app.notifyOfflineReady();
  }
});

app.setUpdateHandler(updateSW);
void app.mount();
