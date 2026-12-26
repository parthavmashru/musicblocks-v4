import { afterEach, expect, it } from 'vitest';
import { makeEmptyStatement } from '@/mocks/tower';
import { useWorkspaceStore } from './workspace';
import { useWorkspaceHistoryStore } from './history';
import { useBrickLayoutStore } from './brick';
import { watchPlacement } from './importPlacement';

afterEach(() => {
    useWorkspaceHistoryStore.getState().clear();
    useWorkspaceStore.setState({ towers: {} });
    useBrickLayoutStore.setState({ coords: {}, positioned: {}, mounted: {} });
});

function pendingGroup() {
    const store = useWorkspaceStore.getState();
    const history = useWorkspaceHistoryStore.getState();
    const root = makeEmptyStatement('old', 0);
    store.createTower({ id: 'old', root, position: { x: 300, y: 20 } });
    history.init();
    for (const [id, x] of [
        ['a', 484],
        ['b', 584],
    ] as const) {
        store.createTower({ id, root: makeEmptyStatement(id, 0), position: { x, y: x } });
    }
    history.commit();
    watchPlacement(useWorkspaceHistoryStore.getState().history[1], undefined, {
        existing: ['old'],
        added: ['a', 'b'],
    });
}

function measure() {
    const { model } = useWorkspaceStore.getState().towers.old.root;
    model.widgetDims = { w: 800, h: 20 };
    model.computeDims();
    useBrickLayoutStore.getState().setCoords('old', { x: 300, y: 20 });
    useBrickLayoutStore.getState().setPositioned({ old: true });
    return 300 + model.dims.w;
}

it('corrects the whole group once and keeps the corrected step on redo', () => {
    pendingGroup();
    const right = measure();
    const { old, a, b } = useWorkspaceStore.getState().towers;
    expect(old.position).toEqual({ x: 300, y: 20 });
    expect(a.position.x).toBeGreaterThan(right);
    expect(b.position).toEqual({ x: a.position.x + 100, y: 584 });
    const history = useWorkspaceHistoryStore.getState();
    expect(history.history).toHaveLength(2);
    history.undo();
    history.redo();
    expect(useWorkspaceStore.getState().towers.a.position).toEqual(a.position);
});

it('resumes measurements when redo restores an unfinished placement', () => {
    pendingGroup();
    const history = useWorkspaceHistoryStore.getState();
    history.undo();
    history.redo();
    const right = measure();
    expect(useWorkspaceStore.getState().towers.a.position.x).toBeGreaterThan(right);
});

it('leaves the group alone after a user moves a member', () => {
    pendingGroup();
    useWorkspaceStore.getState().updateTowerPosition('a', { x: 50, y: 30 });
    measure();
    expect(useWorkspaceStore.getState().towers.a.position).toEqual({ x: 50, y: 30 });
    expect(useWorkspaceStore.getState().towers.b.position.x).toBe(584);
});

it('discards pending layout work even when replacement preserves the same ids', () => {
    pendingGroup();
    const store = useWorkspaceStore.getState();
    store.importWorkspace(store.exportWorkspace(), 'preserve');
    useWorkspaceHistoryStore.getState().commit();
    measure();
    expect(useWorkspaceStore.getState().towers.a.position.x).toBe(484);
});
