import './styles.css';
import { features } from './features';
import { startReadingList } from './list-shell/list-shell';
import { openSavedLinkRepository } from './saved-link-repository';

const root = document.querySelector<HTMLElement>('#app');

if (root) {
  void startReadingList(root, { open: () => openSavedLinkRepository(), features });
}
