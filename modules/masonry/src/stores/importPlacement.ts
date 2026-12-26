import type { ExportedProject } from '@/@types/import-export.types';
import type { TowerState } from '@/@types/workspace.types';
import { useBrickLayoutStore } from './brick';
import { useWorkspaceStore } from './workspace';
import { useWorkspaceHistoryStore } from './history';
import { HOME_COLUMN_WIDTH, HOME_GAP } from '@/utils/constants';
import { listVisibleNodes, traverseTopDown } from '@/utils/tower-traversal';

type Group = { existing: string[]; added: string[] };

// Keep unfinished placement with the undo step, outside the project file format.
const pending = new WeakMap<ExportedProject, Group[]>();
let unsubscribe: (() => void) | undefined;

/** Measure the occupied area and translate a project as a single group. */
export function importOffset(existing: TowerState[], added: TowerState[]) {
    const { coords, positioned } = useBrickLayoutStore.getState();
    let right = -Infinity;
    let settled = true;
    for (const tower of existing) {
        for (const { model } of listVisibleNodes(tower.root)) {
            const x = Math.max(tower.position.x, coords[model.id]?.x ?? model.position.x);
            right = Math.max(right, x + (model.dims.w || HOME_COLUMN_WIDTH));
            if (!positioned[model.id] || !model.dims.w) settled = false;
        }
    }
    const left = added.reduce((min, tower) => Math.min(min, tower.position.x), Infinity);
    return { offset: Math.max(0, right + HOME_GAP - left), settled };
}

/** Stop listening when a workspace or history is discarded. */
export function cancelPlacement() {
    unsubscribe?.();
    unsubscribe = undefined;
}

/** Resume incomplete groups when restoring a snapshot or recording a subsequent edit. */
export function watchPlacement(
    snapshot: ExportedProject,
    previous?: ExportedProject,
    group?: Group,
) {
    if (previous && !unsubscribe) return;
    cancelPlacement();
    const groups = [...(pending.get(previous ?? snapshot) ?? [])];
    if (group) groups.push(group);
    if (!groups.length) return;

    const initial = useWorkspaceStore.getState().towers;
    const saved = new Map(previous?.towers.map((tower) => [tower.id, tower.position]));
    const active = groups.filter(({ added }) =>
        added.every((id) => {
            const at = initial[id]?.position;
            const old = saved.get(id);
            return at && (!previous || (at.x === old?.x && at.y === old.y));
        }),
    );
    if (!active.length) return;
    pending.set(snapshot, active);

    unsubscribe = useBrickLayoutStore.subscribe(
        (state) => state.positioned,
        () => {
            const { towers } = useWorkspaceStore.getState();
            const { history, currentIndex } = useWorkspaceHistoryStore.getState();
            if (history[currentIndex] !== snapshot) return cancelPlacement();

            const updated = { ...towers };
            const moved = new Set<string>();
            const remaining: Group[] = [];
            const layout = useBrickLayoutStore.getState();
            for (const entry of active) {
                const { existing, added } = entry;
                // A drag replaces the position object. Never override that choice.
                if (added.some((id) => towers[id]?.position !== initial[id].position)) continue;
                const anchors = existing.map((id) => updated[id]).filter(Boolean);
                const { offset, settled } = importOffset(
                    anchors,
                    added.map((id) => updated[id]),
                );
                if (!settled) {
                    remaining.push(entry);
                    continue;
                }
                if (!offset) continue;
                for (const id of added) {
                    const tower = updated[id];
                    const position = { ...tower.position, x: tower.position.x + offset };
                    updated[id] = { ...tower, position };
                    moved.add(id);
                    if (layout.positioned[tower.root.model.id]) {
                        const nodes = traverseTopDown(tower.root, position);
                        layout.setCoords(
                            Object.fromEntries(
                                nodes.map(({ model }) => [model.id, model.position]),
                            ),
                        );
                    }
                }
            }
            if (!moved.size && remaining.length === active.length) return;
            cancelPlacement();
            pending.delete(snapshot);
            if (!moved.size && !remaining.length) return;
            const next = {
                ...snapshot,
                towers: snapshot.towers.map((tower) =>
                    moved.has(tower.id)
                        ? { ...tower, position: { ...updated[tower.id].position } }
                        : tower,
                ),
            };
            const steps = history.slice();
            steps[currentIndex] = next;
            useWorkspaceHistoryStore.setState({ history: steps });
            if (moved.size) useWorkspaceStore.setState({ towers: updated });
            if (remaining.length) {
                pending.set(next, remaining);
                watchPlacement(next);
            }
        },
    );
}
