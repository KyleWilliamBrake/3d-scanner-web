import { lazy, Suspense, useEffect, useState, type MouseEvent } from 'react'
import type { User } from 'firebase/auth'
import './index.css'
import Banner from './Banner.tsx'
import Navbar from './Navbar.tsx'
import Cards from './Cards.tsx'
import BluetoothScanner from './BluetoothScanner.tsx'
import { cardItems, type CardItem } from './cardData'
import AuthGate from './AuthGate.tsx'

const ProjectWorkspace = lazy(() => import('./ProjectWorkspace.tsx'));

const DELETED_CARDS_STORAGE_KEY = 'scanner-deleted-card-ids';
const PERMANENTLY_DELETED_CARDS_STORAGE_KEY = 'scanner-permanently-deleted-card-ids';
const CARD_TITLE_STORAGE_PREFIX = 'scanner-card-title-';
const CARD_DESCRIPTION_STORAGE_PREFIX = 'scanner-card-description-';
const CUSTOM_CARDS_STORAGE_KEY = 'scanner-custom-cards';

function isCardItem(value: unknown): value is CardItem {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'title' in value &&
    typeof value.title === 'string' &&
    'description' in value &&
    typeof value.description === 'string'
  );
}

function getStoredCardIds(key: string): string[] {
  return (localStorage.getItem(key) ?? '')
    .split(',')
    .filter(Boolean);
}

function getStoredCards(): CardItem[] {
  let customCards: CardItem[] = [];
  try {
    const savedCustomCards = localStorage.getItem(CUSTOM_CARDS_STORAGE_KEY);
    if (savedCustomCards !== null) {
      const parsedCustomCards: unknown = JSON.parse(savedCustomCards);
      if (!Array.isArray(parsedCustomCards) || !parsedCustomCards.every(isCardItem)) {
        throw new Error('Saved custom projects have an invalid format.');
      }
      customCards = parsedCustomCards;
    }
  } catch (error) {
    console.error('Could not load custom projects.', error);
  }

  return [...cardItems, ...customCards].map((card) => ({
    ...card,
    title: localStorage.getItem(`${CARD_TITLE_STORAGE_PREFIX}${card.id}`) ?? card.title,
    description:
      localStorage.getItem(`${CARD_DESCRIPTION_STORAGE_PREFIX}${card.id}`) ?? card.description,
  }));
}

function AppContent({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [query, setQuery] = useState('');
  const [path, setPath] = useState(() => window.location.pathname);
  const [cards, setCards] = useState(getStoredCards);
  const [deletedCardIds, setDeletedCardIds] = useState(() => getStoredCardIds(DELETED_CARDS_STORAGE_KEY));
  const [permanentlyDeletedCardIds, setPermanentlyDeletedCardIds] = useState(
    () => getStoredCardIds(PERMANENTLY_DELETED_CARDS_STORAGE_KEY)
  );
  const deletedIds = new Set(deletedCardIds);
  const permanentlyDeletedIds = new Set(permanentlyDeletedCardIds);
  const projects = cards.filter(({ id }) => !deletedIds.has(id) && !permanentlyDeletedIds.has(id));
  const trashedCards = cards.filter(({ id }) => deletedIds.has(id) && !permanentlyDeletedIds.has(id));
  const projectPathPrefix = '/projects/';
  const workspaceCardId = path.startsWith(projectPathPrefix)
    ? path.slice(projectPathPrefix.length)
    : null;
  const workspaceCard = cards.find(
    ({ id }) => id === workspaceCardId && !permanentlyDeletedIds.has(id)
  );

  useEffect(() => {
    function syncPathWithHistory() {
      setPath(window.location.pathname);
    }

    window.addEventListener('popstate', syncPathWithHistory);
    return () => window.removeEventListener('popstate', syncPathWithHistory);
  }, []);

  function handleInternalNavigation(event: MouseEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !(event.target instanceof Element)
    ) {
      return;
    }

    const anchor = event.target.closest('a[href]');
    if (!(anchor instanceof HTMLAnchorElement) || anchor.target === '_blank' || anchor.hasAttribute('download')) {
      return;
    }

    const destination = new URL(anchor.href, window.location.href);
    if (destination.origin !== window.location.origin) {
      return;
    }

    event.preventDefault();
    window.history.pushState({}, '', `${destination.pathname}${destination.search}${destination.hash}`);
    setPath(destination.pathname);
  }

  function moveCardToTrash(id: string) {
    const updatedIds = [...new Set([...deletedCardIds, id])];
    localStorage.setItem(DELETED_CARDS_STORAGE_KEY, updatedIds.join(','));
    setDeletedCardIds(updatedIds);
  }

  function updateCard(updatedCard: CardItem) {
    localStorage.setItem(`${CARD_TITLE_STORAGE_PREFIX}${updatedCard.id}`, updatedCard.title);
    localStorage.setItem(`${CARD_DESCRIPTION_STORAGE_PREFIX}${updatedCard.id}`, updatedCard.description);
    setCards((currentCards) =>
      currentCards.map((card) => card.id === updatedCard.id ? updatedCard : card)
    );
  }

  function createCard(project: Omit<CardItem, 'id'>) {
    const newCard: CardItem = {
      id: `project-${crypto.randomUUID()}`,
      ...project,
    };
    const savedCustomCards = localStorage.getItem(CUSTOM_CARDS_STORAGE_KEY);
    const customCards: unknown = savedCustomCards === null ? [] : JSON.parse(savedCustomCards);
    if (!Array.isArray(customCards) || !customCards.every(isCardItem)) {
      throw new Error('Saved custom projects have an invalid format.');
    }
    localStorage.setItem(CUSTOM_CARDS_STORAGE_KEY, JSON.stringify([...customCards, newCard]));
    setCards((currentCards) => [...currentCards, newCard]);
  }

  function restoreCards(ids: string[]) {
    const idsToRestore = new Set(ids.filter((id) => deletedIds.has(id) && !permanentlyDeletedIds.has(id)));
    if (idsToRestore.size === 0) {
      return;
    }

    const updatedIds = deletedCardIds.filter((id) => !idsToRestore.has(id));
    localStorage.setItem(DELETED_CARDS_STORAGE_KEY, updatedIds.join(','));
    setDeletedCardIds(updatedIds);
  }

  function permanentlyDeleteCards(ids: string[]) {
    const idsToDelete = new Set(ids.filter((id) => deletedIds.has(id)));
    if (idsToDelete.size === 0) {
      return;
    }

    const updatedDeletedIds = deletedCardIds.filter((id) => !idsToDelete.has(id));
    const updatedPermanentlyDeletedIds = [
      ...new Set([...permanentlyDeletedCardIds, ...idsToDelete]),
    ];

    localStorage.setItem(DELETED_CARDS_STORAGE_KEY, updatedDeletedIds.join(','));
    localStorage.setItem(PERMANENTLY_DELETED_CARDS_STORAGE_KEY, updatedPermanentlyDeletedIds.join(','));
    setDeletedCardIds(updatedDeletedIds);
    setPermanentlyDeletedCardIds(updatedPermanentlyDeletedIds);
  }

  let page: 'home' | 'projects' | 'trash' | 'scanner' | 'workspace' = 'home';
  if (workspaceCardId !== null) {
    page = 'workspace';
  } else if (path === '/scanner') {
    page = 'scanner';
  } else if (path === '/models-and-projects') {
    page = 'projects';
  } else if (path === '/trash') {
    page = 'trash';
  }

  return (
    <div className="AppShell" onClick={handleInternalNavigation}>
      <Banner
        query={query}
        onQueryChange={setQuery}
        showSearch={page !== 'workspace'}
        userEmail={user.email ?? 'Signed in'}
        onSignOut={onSignOut}
      />
      {page !== 'workspace' && (
        <>
          <Navbar activePath={path} />
        </>
      )}
      {page === 'scanner' ? (
        <BluetoothScanner />
      ) : page === 'projects' ? (
        <Cards
          title="Models and Projects"
          cards={projects}
          query={query}
          onDeleteCard={moveCardToTrash}
          onUpdateCard={updateCard}
          onCreateCard={createCard}
        />
      ) : page === 'trash' ? (
        trashedCards.length > 0 ? (
          <Cards
            title="Trash"
            cards={trashedCards}
            query={query}
            onRestoreCard={(id) => restoreCards([id])}
            onRestoreSelected={restoreCards}
            onDeleteSelected={permanentlyDeleteCards}
          />
        ) : (
          <section className="CardsSection">
            <h1 className="CardsHeading">Trash</h1>
            <p className="PageMessage">Trash is empty.</p>
          </section>
        )
      ) : page === 'workspace' ? (
        workspaceCard ? (
          <Suspense fallback={<section className="ProjectWorkspace">Loading workspace...</section>}>
            <ProjectWorkspace project={workspaceCard} />
          </Suspense>
        ) : (
          <section className="CardsSection">
            <h1 className="CardsHeading">Project not found</h1>
          </section>
        )
      ) : (
        <section className="CardsSection">
          <h1 className="CardsHeading">Home</h1>
          <p className="PageMessage">Welcome to Scanner.</p>
        </section>
      )}
    </div>
  )
}

function App() {
  return (
    <AuthGate>
      {(user, onSignOut) => <AppContent user={user} onSignOut={onSignOut} />}
    </AuthGate>
  )
}

export default App
