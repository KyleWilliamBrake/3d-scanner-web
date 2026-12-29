import "./index.css"
import { useCallback, useRef, useState, type KeyboardEvent } from 'react'
import type { CardItem } from './cardData'
import PointCloudPreview from './PointCloudPreview'

type CardsProps = {
    query: string;
    title: string;
    cards: CardItem[];
    onDeleteCard?: (id: string) => void;
    onUpdateCard?: (card: CardItem) => void;
    onRestoreCard?: (id: string) => void;
    onRestoreSelected?: (ids: string[]) => void;
    onDeleteSelected?: (ids: string[]) => void;
    onCreateCard?: (project: Omit<CardItem, 'id'>) => void;
};

export default function Cards({
    query,
    title,
    cards,
    onDeleteCard,
    onUpdateCard,
    onRestoreCard,
    onRestoreSelected,
    onDeleteSelected,
    onCreateCard,
}: CardsProps) {
    const [selectedCardIds, setSelectedCardIds] = useState<string[]>([]);
    const [editingCardId, setEditingCardId] = useState<string | null>(null);
    const [openMenuCardId, setOpenMenuCardId] = useState<string | null>(null);
    const [sortAlphabetically, setSortAlphabetically] = useState(false);
    const [draftTitle, setDraftTitle] = useState('');
    const [draftDescription, setDraftDescription] = useState('');
    const [isCreatingProject, setIsCreatingProject] = useState(false);
    const [newProjectTitle, setNewProjectTitle] = useState('');
    const [newProjectDescription, setNewProjectDescription] = useState('');
    const [createProjectError, setCreateProjectError] = useState<string | null>(null);
    const [projectPointCounts, setProjectPointCounts] = useState<Record<string, number>>({});
    const createProjectTriggerRef = useRef<HTMLButtonElement>(null);
    const projectNameInputRef = useRef<HTMLInputElement>(null);
    const projectCancelRef = useRef<HTMLButtonElement>(null);
    const updateProjectPointCount = useCallback((projectId: string, count: number) => {
        setProjectPointCounts((currentCounts) =>
            currentCounts[projectId] === count
                ? currentCounts
                : { ...currentCounts, [projectId]: count }
        );
    }, []);
    const normalizedQuery = query.trim().toLowerCase();
    const matchingCards = cards.filter(({ title, description }) =>
        `${title} ${description}`.toLowerCase().includes(normalizedQuery)
    );
    const visibleCards = sortAlphabetically
        ? matchingCards.sort((first, second) => first.title.localeCompare(second.title))
        : matchingCards;
    const visibleCardIds = visibleCards.map(({ id }) => id);
    const canSelectCards = Boolean(onRestoreSelected || onDeleteSelected);
    const allVisibleCardsSelected =
        visibleCardIds.length > 0 && visibleCardIds.every((id) => selectedCardIds.includes(id));

    function toggleSelectAll() {
        setSelectedCardIds((currentIds) =>
            allVisibleCardsSelected
                ? currentIds.filter((id) => !visibleCardIds.includes(id))
                : [...new Set([...currentIds, ...visibleCardIds])]
        );
    }

    function toggleCardSelection(id: string) {
        setSelectedCardIds((currentIds) =>
            currentIds.includes(id)
                ? currentIds.filter((selectedId) => selectedId !== id)
                : [...currentIds, id]
        );
    }

    function closeCreateProjectDialog() {
        setIsCreatingProject(false);
        createProjectTriggerRef.current?.focus();
    }

    function handleCreateProjectDialogKeyDown(event: KeyboardEvent<HTMLFormElement>) {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeCreateProjectDialog();
        } else if (
            event.key === 'Tab' &&
            event.shiftKey &&
            document.activeElement === projectNameInputRef.current
        ) {
            event.preventDefault();
            projectCancelRef.current?.focus();
        } else if (
            event.key === 'Tab' &&
            !event.shiftKey &&
            document.activeElement === projectCancelRef.current
        ) {
            event.preventDefault();
            projectNameInputRef.current?.focus();
        }
    }

    return (
        <section className="CardsSection">
            <h1 className="CardsHeading">{title}</h1>
            <div className="CardsToolbar">
                {canSelectCards ? (
                    <>
                        <label>
                            <input
                                type="checkbox"
                                checked={allVisibleCardsSelected}
                                disabled={visibleCardIds.length === 0}
                                onChange={toggleSelectAll}
                            />
                            Select all
                        </label>
                        <div className="CardsToolbarActions">
                            {onRestoreSelected && (
                                <button
                                    type="button"
                                    disabled={selectedCardIds.length === 0}
                                    onClick={() => {
                                        onRestoreSelected(selectedCardIds);
                                        setSelectedCardIds([]);
                                    }}
                                >
                                    Restore selected ({selectedCardIds.length})
                                </button>
                            )}
                            {onDeleteSelected && (
                                <button
                                    type="button"
                                    disabled={selectedCardIds.length === 0}
                                    onClick={() => {
                                        onDeleteSelected(selectedCardIds);
                                        setSelectedCardIds([]);
                                    }}
                                >
                                    Delete selected items ({selectedCardIds.length})
                                </button>
                            )}
                        </div>
                    </>
                ) : null}
                <label className="CardsSort">
                    Sort by
                    <select
                        value={sortAlphabetically ? 'alphabetical' : 'default'}
                        onChange={(event) => setSortAlphabetically(event.target.value === 'alphabetical')}
                    >
                        <option value="default">Default order</option>
                        <option value="alphabetical">Alphabetical (A-Z)</option>
                    </select>
                </label>
                {onCreateCard && (
                    <button
                        ref={createProjectTriggerRef}
                        className="CreateProjectButton"
                        type="button"
                        onClick={() => {
                            setIsCreatingProject(true);
                            setCreateProjectError(null);
                        }}
                    >
                        New project
                    </button>
                )}
            </div>
            {isCreatingProject && onCreateCard && (
                <div
                    className="ProjectCreateOverlay"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget) {
                            closeCreateProjectDialog();
                        }
                    }}
                >
                    <form
                        className="ProjectCreateDialog"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="CreateProjectTitle"
                        onSubmit={(event) => {
                            event.preventDefault();
                            const trimmedTitle = newProjectTitle.trim();
                            if (!trimmedTitle) {
                                setCreateProjectError('Enter a project name.');
                                return;
                            }

                            try {
                                onCreateCard({
                                    title: trimmedTitle,
                                    description: newProjectDescription.trim(),
                                });
                                setNewProjectTitle('');
                                setNewProjectDescription('');
                                setCreateProjectError(null);
                                closeCreateProjectDialog();
                            } catch (error) {
                                console.error('Could not create the project.', error);
                                setCreateProjectError(
                                    error instanceof Error
                                        ? error.message
                                        : 'The project could not be created.'
                                );
                            }
                        }}
                        onKeyDown={handleCreateProjectDialogKeyDown}
                    >
                        <h2 id="CreateProjectTitle">Create a project</h2>
                        <label htmlFor="NewProjectName">Project name</label>
                        <input
                            ref={projectNameInputRef}
                            id="NewProjectName"
                            autoFocus
                            required
                            value={newProjectTitle}
                            onChange={(event) => setNewProjectTitle(event.target.value)}
                        />
                        <label htmlFor="NewProjectDescription">Description</label>
                        <input
                            id="NewProjectDescription"
                            value={newProjectDescription}
                            onChange={(event) => setNewProjectDescription(event.target.value)}
                        />
                        {createProjectError && (
                            <p className="ProjectCreateError" role="alert">{createProjectError}</p>
                        )}
                        <div className="ProjectCreateActions">
                            <button type="submit">Create project</button>
                            <button
                                ref={projectCancelRef}
                                type="button"
                                onClick={() => {
                                    setCreateProjectError(null);
                                    closeCreateProjectDialog();
                                }}
                            >
                                Cancel
                            </button>
                        </div>
                    </form>
                </div>
            )}
            <div className="CardsGrid">
                {visibleCards.map(({ id, title, description }) => (
                    <article
                        className={`Card${selectedCardIds.includes(id) ? ' Card--selected' : ''}`}
                        key={id}
                    >
                        {editingCardId !== id && (
                            <a
                                className="CardOpen"
                                href={`/projects/${id}`}
                                aria-label={`Open ${title} workspace`}
                            />
                        )}
                        {editingCardId !== id && (
                            <PointCloudPreview
                                projectId={id}
                                projectTitle={title}
                                onPointsCountChange={updateProjectPointCount}
                            />
                        )}
                        {(onUpdateCard || onDeleteCard) && editingCardId !== id && (
                            <div className="CardActions">
                                <button
                                    className="CardMenuTrigger"
                                    type="button"
                                    aria-label={`Actions for ${title}`}
                                    aria-expanded={openMenuCardId === id}
                                    aria-controls={`card-actions-${id}`}
                                    onClick={() =>
                                        setOpenMenuCardId((currentId) => currentId === id ? null : id)
                                    }
                                >
                                    ⋮
                                </button>
                                {openMenuCardId === id && (
                                    <div className="CardMenu" id={`card-actions-${id}`}>
                                        {onUpdateCard && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setEditingCardId(id);
                                                    setDraftTitle(title);
                                                    setDraftDescription(description);
                                                    setOpenMenuCardId(null);
                                                }}
                                            >
                                                Edit
                                            </button>
                                        )}
                                        {onDeleteCard && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onDeleteCard(id);
                                                    setOpenMenuCardId(null);
                                                }}
                                            >
                                                Delete
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                        {onRestoreCard && (
                            <button
                                className="CardRestore"
                                type="button"
                                aria-label={`Restore ${title}`}
                                onClick={() => onRestoreCard(id)}
                            >
                                Restore
                            </button>
                        )}
                        {canSelectCards && (
                            <input
                                className="CardSelect"
                                type="checkbox"
                                aria-label={`Select ${title}`}
                                checked={selectedCardIds.includes(id)}
                                onChange={() => toggleCardSelection(id)}
                            />
                        )}
                        {editingCardId === id ? (
                            <form
                                className="CardEditor"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    onUpdateCard?.({
                                        id,
                                        title: draftTitle,
                                        description: draftDescription,
                                    });
                                    setEditingCardId(null);
                                }}
                            >
                                <input
                                    aria-label="Card title"
                                    required
                                    value={draftTitle}
                                    onChange={(event) => setDraftTitle(event.target.value)}
                                />
                                <input
                                    aria-label="Card description"
                                    value={draftDescription}
                                    onChange={(event) => setDraftDescription(event.target.value)}
                                />
                                <div className="CardEditorActions">
                                    <button type="submit">Save</button>
                                    <button type="button" onClick={() => setEditingCardId(null)}>
                                        Cancel
                                    </button>
                                </div>
                            </form>
                        ) : (
                            <div className="CardText">
                                <h2>{title}</h2>
                                <p>{description}</p>
                                {(projectPointCounts[id] ?? 0) > 0 && (
                                    <p className="CardPointCount">
                                        {projectPointCounts[id].toLocaleString()} points
                                    </p>
                                )}
                            </div>
                        )}
                    </article>
                ))}
            </div>
        </section>
    )
}