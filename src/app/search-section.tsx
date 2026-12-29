/** Preferences → Search: the fallback chain of search and page-reading
 * sources. The list order is the try order; rows sort by drag like the agent
 * list. A row action opens Search Edit for that source. Each instance keeps
 * its own keychain key; the keyless Exa default needs none. */

import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Pencil, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { paper } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { PreferencesSection, rowActionReveal } from "./preferences-section";
import { SearchProviderIcon } from "./search-provider-icon";
import { sourceLabel } from "./search-provider";
import {
  readSearchSources,
  removeProviderKey,
  searchKeyRef,
  subscribeUserData,
  writeSearchSources,
  type SearchProviderId,
  type SearchSource,
} from "./user-data";

/** Sources that take an API key; Exa's is optional (keyless by default). */
const KEYED: readonly SearchProviderId[] = [
  "exa",
  "firecrawl",
  "tavily",
  "http",
];
const COMMON_SOURCES: readonly SearchProviderId[] = [
  "exa",
  "firecrawl",
  "tavily",
  "searxng",
];
const ADVANCED_SOURCES: readonly SearchProviderId[] = ["http", "mcp"];

/** One chain row: the stock sortable pattern, handle on the grip. */
function SortableSourceRow({
  source,
  onEdit,
  onRemove,
}: {
  source: SearchSource;
  onEdit: (source: SearchSource) => void;
  onRemove: (source: SearchSource) => void;
}) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: source.id });
  return (
    <Item
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      variant="outline"
      size="sm"
      className={cn(isDragging && "opacity-50")}
      data-slot="aui_search-source"
    >
      <ItemMedia>
        <Button
          variant="ghost"
          size="icon-sm"
          className="cursor-grab text-muted-foreground"
          aria-label={t("search.reorder")}
          {...attributes}
          {...listeners}
          data-slot="aui_search-grip"
        >
          <GripVertical />
        </Button>
      </ItemMedia>
      <ItemMedia variant="icon" className="text-muted-foreground">
        <SearchProviderIcon kind={source.kind} className="size-8" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          <span className="truncate">{sourceLabel(source)}</span>
        </ItemTitle>
      </ItemContent>
      <ItemActions>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("search.edit")}
          className={rowActionReveal}
          onClick={() => onEdit(source)}
          data-slot="aui_search-edit"
        >
          <Pencil />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("search.remove")}
          className={cn(rowActionReveal, "hover:text-destructive")}
          onClick={() => onRemove(source)}
          data-slot="aui_search-remove"
        >
          <Trash2 />
        </Button>
        <Switch
          checked={source.enabled}
          onCheckedChange={(value) =>
            writeSearchSources(
              readSearchSources().map((s) =>
                s.id === source.id ? { ...s, enabled: value } : s,
              ),
            )
          }
          aria-label={t("search.enabled")}
          data-slot="aui_search-enabled"
        />
      </ItemActions>
    </Item>
  );
}

export function SearchSection({
  onEdit,
}: {
  onEdit?: (sourceId: string) => void;
}) {
  const { t } = useTranslation();
  const sources = useSyncExternalStore(subscribeUserData, readSearchSources);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<SearchSource | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);

  const sensors = useSensors(
    // A small distance keeps plain clicks selecting, not dragging.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const add = (kind: SearchProviderId) => {
    let id: string = kind;
    let n = 2;
    while (sources.some((s) => s.id === id)) id = `${kind}-${n++}`;
    const next: SearchSource = { id, kind, enabled: true };
    if (KEYED.includes(kind)) next.keyRef = searchKeyRef(id);
    writeSearchSources([...readSearchSources(), next]);
    setAdding(false);
    onEdit?.(id);
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const current = readSearchSources();
    const from = current.findIndex((s) => s.id === active.id);
    const to = current.findIndex((s) => s.id === over.id);
    if (from < 0 || to < 0) return;
    writeSearchSources(arrayMove(current, from, to));
  };

  const remove = async (source: SearchSource) => {
    setKeyError(null);
    writeSearchSources(readSearchSources().filter((s) => s.id !== source.id));
    if (source.keyRef) {
      try {
        await removeProviderKey(source.keyRef);
      } catch {
        setKeyError(t("search.keyFailed"));
      }
    }
    setRemoving(null);
  };

  return (
    <div className="flex flex-col gap-5" data-slot="aui_search-section">
      <PreferencesSection
        title={t("search.section")}
        action={
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setAdding((open) => !open)}
            data-slot="aui_search-add"
          >
            {t("search.add")}
          </Button>
        }
      >
        {adding && (
          <div className={cn(paper, "overflow-hidden rounded-3xl p-1")}>
            <Command className="rounded-none bg-transparent p-0">
              <CommandInput
                aria-label={t("search.pick")}
                placeholder={t("search.pick")}
              />
              <CommandList className="max-h-56">
                <CommandGroup>
                  {COMMON_SOURCES.map((kind) => (
                    <CommandItem key={kind} onSelect={() => add(kind)}>
                      <SearchProviderIcon
                        kind={kind}
                        className="text-muted-foreground"
                      />
                      {t(`search.provider.${kind}`)}
                    </CommandItem>
                  ))}
                </CommandGroup>
                <CommandGroup heading={t("search.addAdvanced")}>
                  {ADVANCED_SOURCES.map((kind) => (
                    <CommandItem key={kind} onSelect={() => add(kind)}>
                      <SearchProviderIcon
                        kind={kind}
                        className="text-muted-foreground"
                      />
                      {t(`search.provider.${kind}`)}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </div>
        )}
        {sources.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("search.empty")}</p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
          >
            <SortableContext
              items={sources.map((s) => s.id)}
              strategy={verticalListSortingStrategy}
            >
              <ItemGroup>
                {sources.map((source) => (
                  <SortableSourceRow
                    key={source.id}
                    source={source}
                    onEdit={(s) => onEdit?.(s.id)}
                    onRemove={(s) => setRemoving(s)}
                  />
                ))}
              </ItemGroup>
            </SortableContext>
          </DndContext>
        )}
        {keyError && <p className="text-destructive text-sm">{keyError}</p>}
      </PreferencesSection>
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("search.removeTitle", {
                name: removing ? sourceLabel(removing) : "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("search.removeDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => removing && void remove(removing)}
            >
              {t("action.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
