import { useEffect, useMemo, useState, type DragEvent, type MouseEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Calendar,
  Camera,
  CheckSquare,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  Edit2,
  Eye,
  FileImage,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  Grid2x2,
  List,
  MoreHorizontal,
  Printer,
  QrCode,
  Scissors,
  Share2,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  FRENCH_MONTHS,
  type ClassificationType,
  type ClipboardState,
  type CompanyNode,
  type DocumentFormat,
  type DocumentRecord,
  type DocumentTypeItem,
  type GedClassification,
  type MonthNode,
  type PaginationMeta,
  type SubCompanyNode,
  type UserProfile,
  type YearNode,
} from '../types/ged.ts';
import { api, fetchAuthenticatedBlob } from '../lib/api.ts';
import { downloadDocument, printDocument } from '../lib/documentActions.ts';
import { formatDateFr, formatLabel, getSuggestedNextYear } from '../lib/format.ts';
import { PaginationBar } from './PaginationBar.tsx';
import { ClassificationTypeCheckboxes } from './ClassificationTypeCheckboxes.tsx';

function DocumentThumbnail({ doc }: { doc: DocumentRecord }) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    if (doc.format !== 'image') return;
    let active = true;
    let url: string | null = null;
    fetchAuthenticatedBlob(`/api/documents/${encodeURIComponent(doc.id)}/file`)
      .then(({ blob }) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setThumbUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc.id, doc.format]);

  if (doc.format === 'image' && thumbUrl) {
    return (
      <img
        src={thumbUrl}
        alt={doc.title}
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
      />
    );
  }

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400">
      {doc.format === 'image' ? (
        <FileImage className="w-8 h-8" />
      ) : (
        <FileText className="w-8 h-8" style={{ color: doc.format === 'pdf' ? doc.documentTypeColor : undefined }} />
      )}
      <span className="text-xs font-mono-tabular font-bold tracking-wide text-zinc-800 dark:text-zinc-200">
        {formatLabel(doc.format)}
      </span>
    </div>
  );
}

interface ExplorerViewProps {
  classifications: GedClassification[];
  tree: YearNode[];
  level: 'root' | 'year' | 'month' | 'company' | 'sub_company';
  nodeId?: string;
  user: UserProfile;
  documentTypes: DocumentTypeItem[];
  clipboard: ClipboardState | null;
  refreshTick: number;
  onNavigateLevel: (level: 'root' | 'year' | 'month' | 'company' | 'sub_company', id?: string) => void;
  onRefreshAll: () => void;
  onOpenUpload: (subCompanyId: string, pathLabel: string, droppedFiles?: File[]) => void;
  onOpenScanner: (subCompanyId: string, pathLabel: string) => void;
  onOpenPhysicalScanner: (subCompanyId: string, pathLabel: string) => void;
  onPreviewDocument: (doc: DocumentRecord) => void;
  onShareDocument: (doc: DocumentRecord) => void;
  onSetClipboard: (clip: ClipboardState | null) => void;
  onPasteHere: (targetSubCompanyId: string) => Promise<void>;
  onOpenMoveCopyModal: (mode: 'copy' | 'move', docs: DocumentRecord[]) => void;
  onTrashDocuments: (docs: DocumentRecord[]) => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

type SortKey = 'title' | 'type' | 'createdAt';

export function ExplorerView({
  classifications,
  tree,
  level,
  nodeId,
  user,
  documentTypes,
  clipboard,
  refreshTick,
  onNavigateLevel,
  onRefreshAll,
  onOpenUpload,
  onOpenScanner,
  onOpenPhysicalScanner,
  onPreviewDocument,
  onShareDocument,
  onSetClipboard,
  onPasteHere,
  onOpenMoveCopyModal,
  onTrashDocuments,
  onToast,
}: ExplorerViewProps) {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 1,
  });
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sortKey, setSortKey] = useState<SortKey>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [typeFilter, setTypeFilter] = useState('');
  const [formatFilter, setFormatFilter] = useState<'' | DocumentFormat>('');
  const [tagFilter, setTagFilter] = useState('');
  const [draggingOver, setDraggingOver] = useState(false);

  // Context menu & action menu state
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; doc: DocumentRecord } | null>(null);

  // Folder create/rename inline modal state
  const [folderDialog, setFolderDialog] = useState<{
    kind: 'create' | 'rename';
    targetType: 'year' | 'month' | 'company' | 'sub_company';
    parentId?: string;
    itemId?: string;
    initialValue: string;
    monthNumber?: number;
  } | null>(null);
  const [folderInput, setFolderInput] = useState('');
  const [monthChoice, setMonthChoice] = useState<number>(new Date().getMonth() + 1);
  const [savingFolder, setSavingFolder] = useState(false);

  // Confirm folder delete state
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<{
    targetType: 'year' | 'month' | 'company' | 'sub_company';
    id: string;
    name: string;
  } | null>(null);
  const [savingClsType, setSavingClsType] = useState(false);

  const canManageStructure = user.isAdmin || user.permissions.manageStructure;
  const canUploadScan = user.isAdmin || user.permissions.uploadScan;
  const canDownload = user.isAdmin || user.permissions.download;
  const canShare = user.isAdmin || user.permissions.share;
  const canPrint = user.isAdmin || user.permissions.print;
  const canMoveCopy = user.isAdmin || user.permissions.moveCopy;
  const canTrash = user.isAdmin || user.permissions.trashManage;

  // Resolve current node & full breadcrumb from classifications
  const resolved = useMemo(() => {
    let classification: GedClassification | undefined;
    let year: YearNode | undefined;
    let month: MonthNode | undefined;
    let company: CompanyNode | undefined;
    let subCompany: SubCompanyNode | undefined;

    if (level === 'root') {
      classification = (nodeId ? classifications.find((c) => c.id === nodeId) : undefined) || classifications[0];
    } else if (level === 'year') {
      year = tree.find((y) => y.id === nodeId);
      if (year) {
        classification = classifications.find((c) => c.id === year!.classificationId);
      }
    } else if (level === 'month') {
      for (const y of tree) {
        const m = y.months.find((mo) => mo.id === nodeId);
        if (m) {
          year = y;
          month = m;
          classification = classifications.find((c) => c.id === y.classificationId);
          break;
        }
      }
    } else if (level === 'company') {
      for (const y of tree) {
        for (const m of y.months) {
          const c = m.companies.find((co) => co.id === nodeId);
          if (c) {
            year = y;
            month = m;
            company = c;
            classification = classifications.find((cls) => cls.id === y.classificationId);
            break;
          }
        }
        if (company) break;
      }
    } else if (level === 'sub_company') {
      for (const y of tree) {
        for (const m of y.months) {
          for (const c of m.companies) {
            const sc = c.subCompanies.find((s) => s.id === nodeId);
            if (sc) {
              year = y;
              month = m;
              company = c;
              subCompany = sc;
              classification = classifications.find((cls) => cls.id === y.classificationId);
              break;
            }
          }
          if (subCompany) break;
        }
        if (subCompany) break;
      }
    }

    return { classification, year, month, company, subCompany };
  }, [classifications, tree, level, nodeId]);

  const isCentre = resolved.classification?.type === 'centre';
  const isDocumentLeaf =
    (level === 'sub_company' && Boolean(resolved.subCompany)) ||
    (level === 'month' && isCentre && Boolean(resolved.month));
  const leafSubCompanyId =
    level === 'sub_company'
      ? resolved.subCompany?.id
      : isCentre
        ? resolved.month?.directSubCompanyId
        : undefined;
  const monthGroups = useMemo(
    () => (resolved.month ? resolved.month.companies.flatMap((c) => c.subCompanies) : []),
    [resolved.month]
  );

  const pathLabel = [
    resolved.classification?.name,
    resolved.year?.label,
    resolved.month?.label,
    !isCentre ? resolved.subCompany?.name : undefined,
  ]
    .filter(Boolean)
    .join(' / ');

  const handleClassificationTypeChange = async (nextType: ClassificationType) => {
    if (!resolved.classification || resolved.classification.type === nextType || savingClsType) return;
    setSavingClsType(true);
    try {
      await api.updateClassification(resolved.classification.id, { type: nextType });
      onToast(
        'success',
        `Classeur « ${resolved.classification.name} » défini sur ${nextType === 'centre' ? 'Centre' : 'Assurance'}.`
      );
      onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Modification impossible.');
    } finally {
      setSavingClsType(false);
    }
  };

  // Reset to page 1 when switching folder or changing filters/sort
  useEffect(() => {
    setPage(1);
  }, [nodeId, level, isCentre, typeFilter, formatFilter, tagFilter, sortKey, sortDir]);

  // Load paginated documents from server when inside a leaf folder (Assurance Groupe or Centre Mois)
  useEffect(() => {
    setSelectedIds([]);
    setContextMenu(null);
    if (!isDocumentLeaf) {
      setDocuments([]);
      setPagination({ page: 1, pageSize, total: 0, totalPages: 1 });
      return;
    }
    const queryParams =
      level === 'sub_company' && nodeId
        ? { subCompanyId: nodeId }
        : level === 'month' && isCentre && resolved.month
          ? { monthId: resolved.month.id }
          : null;
    if (!queryParams) {
      setDocuments([]);
      setPagination({ page: 1, pageSize, total: 0, totalPages: 1 });
      return;
    }

    let active = true;
    setLoadingDocs(true);
    api
      .getDocuments({
        ...queryParams,
        documentTypeId: typeFilter || undefined,
        format: formatFilter || undefined,
        tag: tagFilter || undefined,
        page,
        pageSize,
        sortBy: sortKey,
        sortDir,
      })
      .then((res) => {
        if (!active) return;
        setDocuments(res.documents);
        setPagination(res.pagination);
        if (res.pagination.page !== page) {
          setPage(res.pagination.page);
        }
      })
      .catch((err: any) => {
        if (active) onToast('error', err?.message || 'Erreur de chargement des documents.');
      })
      .finally(() => {
        if (active) setLoadingDocs(false);
      });
    return () => {
      active = false;
    };
  }, [
    isDocumentLeaf,
    level,
    nodeId,
    isCentre,
    resolved.month?.id,
    typeFilter,
    formatFilter,
    tagFilter,
    page,
    pageSize,
    sortKey,
    sortDir,
    refreshTick,
  ]);

  // Dismiss context menu on click outside or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('click', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'createdAt' ? 'desc' : 'asc');
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const allSelected = documents.length > 0 && documents.every((d) => selectedIds.includes(d.id));

  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds([]);
    else setSelectedIds(documents.map((d) => d.id));
  };

  const selectedDocs = documents.filter((d) => selectedIds.includes(d.id));

  const openContextMenu = (e: MouseEvent, doc: DocumentRecord) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 220);
    const y = Math.min(e.clientY, window.innerHeight - 280);
    setContextMenu({ x, y, doc });
  };

  const handleDragDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingOver(false);
    if (!isDocumentLeaf || !leafSubCompanyId || !canUploadScan) return;
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      onOpenUpload(leafSubCompanyId, pathLabel, dropped);
    }
  };

  // Structure create/rename handlers
  const openCreateChildDialog = () => {
    if (level === 'root') {
      const nextYear = getSuggestedNextYear(resolved.classification?.years || []);
      setFolderInput(nextYear);
      setFolderDialog({ kind: 'create', targetType: 'year', initialValue: nextYear });
    } else if (level === 'year' && resolved.year) {
      const usedNumbers = new Set(resolved.year.months.map((m) => m.monthNumber));
      const nextFree = FRENCH_MONTHS.find((m) => !usedNumbers.has(m.number))?.number ?? 1;
      setMonthChoice(nextFree);
      setFolderDialog({
        kind: 'create',
        targetType: 'month',
        parentId: resolved.year.id,
        initialValue: '',
        monthNumber: nextFree,
      });
    } else if ((level === 'month' || level === 'company') && resolved.month && !isCentre) {
      setFolderInput('');
      setFolderDialog({
        kind: 'create',
        targetType: 'sub_company',
        parentId: resolved.month.id,
        initialValue: '',
      });
    }
  };

  const handleSaveFolderDialog = async () => {
    if (!folderDialog) return;
    setSavingFolder(true);
    try {
      if (folderDialog.kind === 'create') {
        if (folderDialog.targetType === 'year') {
          await api.createYear(folderInput.trim(), resolved.classification?.id);
          onToast('success', `Année ${folderInput.trim()} créée avec ses 12 mois.`);
        } else if (folderDialog.targetType === 'month' && folderDialog.parentId) {
          const found = FRENCH_MONTHS.find((m) => m.number === monthChoice);
          await api.createMonth(folderDialog.parentId, monthChoice, found?.label || `Mois ${monthChoice}`);
          onToast('success', `Mois ${found?.label} ajouté.`);
        } else if (folderDialog.targetType === 'company' && folderDialog.parentId) {
          await api.createCompany(folderDialog.parentId, folderInput.trim());
          onToast('success', `Entreprise « ${folderInput.trim()} » créée.`);
        } else if (folderDialog.targetType === 'sub_company' && folderDialog.parentId) {
          await api.createSubCompanyForMonth(folderDialog.parentId, folderInput.trim());
          onToast('success', `Groupe « ${folderInput.trim()} » créé.`);
        }
      } else if (folderDialog.kind === 'rename' && folderDialog.itemId) {
        if (folderDialog.targetType === 'year') await api.renameYear(folderDialog.itemId, folderInput.trim());
        else if (folderDialog.targetType === 'month') await api.renameMonth(folderDialog.itemId, folderInput.trim());
        else if (folderDialog.targetType === 'company')
          await api.renameCompany(folderDialog.itemId, folderInput.trim());
        else if (folderDialog.targetType === 'sub_company')
          await api.renameSubCompany(folderDialog.itemId, folderInput.trim());
        onToast('success', 'Dossier renommé.');
      }
      setFolderDialog(null);
      onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Opération impossible.');
    } finally {
      setSavingFolder(false);
    }
  };

  const handleDeleteFolder = async () => {
    if (!confirmDeleteFolder) return;
    try {
      if (confirmDeleteFolder.targetType === 'year') await api.deleteYear(confirmDeleteFolder.id);
      else if (confirmDeleteFolder.targetType === 'month') await api.deleteMonth(confirmDeleteFolder.id);
      else if (confirmDeleteFolder.targetType === 'company') await api.deleteCompany(confirmDeleteFolder.id);
      else if (confirmDeleteFolder.targetType === 'sub_company') await api.deleteSubCompany(confirmDeleteFolder.id);
      onToast('info', `Dossier « ${confirmDeleteFolder.name} » supprimé.`);
      setConfirmDeleteFolder(null);
      onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  const addButtonLabel =
    level === 'root'
      ? 'Nouvelle année'
      : level === 'year'
        ? 'Ajouter un mois'
        : (level === 'month' || level === 'company') && !isCentre
          ? 'Nouveau groupe'
          : null;

  return (
    <div
      className="space-y-6 relative"
      onDragOver={(e) => {
        if (isDocumentLeaf && leafSubCompanyId && canUploadScan) {
          e.preventDefault();
          setDraggingOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDraggingOver(false);
      }}
      onDrop={handleDragDropFiles}
    >
      {/* Drag & drop overlay inside leaf folder */}
      {draggingOver && isDocumentLeaf && (
        <div className="fixed inset-0 z-40 bg-zinc-950/60 flex items-center justify-center p-6 pointer-events-none">
          <div className="p-8 rounded-lg bg-white dark:bg-[#161920] border-2 border-dashed border-brand text-center space-y-2 shadow-2xl">
            <Upload className="w-10 h-10 mx-auto text-brand" />
            <p className="font-display text-lg font-bold text-zinc-950 dark:text-zinc-50">
              Déposez vos fichiers pour les archiver ici
            </p>
            <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{pathLabel}</p>
          </div>
        </div>
      )}

      {/* Breadcrumb bar */}
      <nav aria-label="Fil d’Ariane" className="flex flex-wrap items-center gap-1.5 text-sm">
        <button
          type="button"
          onClick={() => onNavigateLevel('root', resolved.classification?.id)}
          className={`hover:text-brand transition-colors cursor-pointer ${
            level === 'root'
              ? 'font-bold text-zinc-950 dark:text-zinc-50'
              : 'font-medium text-zinc-700 dark:text-zinc-300'
          }`}
        >
          {resolved.classification?.name || 'Classeur principal'}
        </button>

        {resolved.year && (
          <>
            <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
            <button
              type="button"
              onClick={() => onNavigateLevel('year', resolved.year!.id)}
              className={`font-mono-tabular hover:text-brand transition-colors cursor-pointer ${
                level === 'year'
                  ? 'font-bold text-zinc-950 dark:text-zinc-50'
                  : 'font-medium text-zinc-700 dark:text-zinc-300'
              }`}
            >
              {resolved.year.label}
            </button>
          </>
        )}

        {resolved.month && (
          <>
            <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
            <button
              type="button"
              onClick={() => onNavigateLevel('month', resolved.month!.id)}
              className={`hover:text-brand transition-colors cursor-pointer ${
                level === 'month'
                  ? 'font-bold text-zinc-950 dark:text-zinc-50'
                  : 'font-medium text-zinc-700 dark:text-zinc-300'
              }`}
            >
              {resolved.month.label}
            </button>
          </>
        )}

        {!isCentre && resolved.subCompany && (
          <>
            <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
            <span className="font-bold text-zinc-950 dark:text-zinc-50">{resolved.subCompany.name}</span>
          </>
        )}
      </nav>

      {/* Level title & primary actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            {level === 'root' && (resolved.classification?.name || 'Classeur principal')}
            {level === 'year' && `Exercice ${resolved.year?.label || ''}`}
            {(level === 'month' || level === 'company') &&
              `${resolved.month?.label || ''} ${resolved.year?.label || ''}`}
            {level === 'sub_company' && (resolved.subCompany?.name || 'Groupe')}
          </h1>

          {level === 'root' && resolved.classification && (
            <ClassificationTypeCheckboxes
              compact
              value={resolved.classification.type || 'assurance'}
              disabled={!canManageStructure || savingClsType}
              onChange={handleClassificationTypeChange}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {addButtonLabel && canManageStructure && (
            <button
              type="button"
              onClick={openCreateChildDialog}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer whitespace-nowrap"
            >
              <FolderPlus className="w-4 h-4" />
              <span>{addButtonLabel}</span>
            </button>
          )}

          {isDocumentLeaf && leafSubCompanyId && (
            <>
              {clipboard && canMoveCopy && (
                <button
                  type="button"
                  onClick={() => onPasteHere(leafSubCompanyId)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-semibold border border-brand text-brand bg-brand-soft cursor-pointer whitespace-nowrap"
                >
                  <ClipboardPaste className="w-4 h-4" />
                  <span>
                    Coller ici ({clipboard.documents.length} {clipboard.mode === 'copy' ? 'copie' : 'dépl.'})
                  </span>
                </button>
              )}

              {canUploadScan && (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenScanner(leafSubCompanyId, pathLabel)}
                    title="Photo"
                    aria-label="Photo"
                    className="h-9 w-9 inline-flex items-center justify-center rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPhysicalScanner(leafSubCompanyId, pathLabel)}
                    title="Scanner (Bureau / TWAIN)"
                    aria-label="Scanner"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Scanner</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenUpload(leafSubCompanyId, pathLabel)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Téléverser</span>
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* NON-LEAF FOLDER GRIDS (Year / Month / Groupe cards) */}
      {level === 'root' && (
        <FolderGrid
          items={(resolved.classification?.years || []).map((y) => ({
            id: y.id,
            title: y.label,
            subtitle: `${y.months.length} mois configuré${y.months.length > 1 ? 's' : ''}`,
            icon: 'year',
          }))}
          emptyTitle="Aucune année configurée"
          emptySubtitle="Créez une première année d’archivage pour structurer vos dossiers."
          canManage={canManageStructure}
          onOpen={(id) => onNavigateLevel('year', id)}
          onRename={(id, current) => {
            setFolderInput(current);
            setFolderDialog({ kind: 'rename', targetType: 'year', itemId: id, initialValue: current });
          }}
          onDelete={(id, name) => setConfirmDeleteFolder({ targetType: 'year', id, name })}
          onCreate={openCreateChildDialog}
          createLabel="Créer une année"
        />
      )}

      {level === 'year' && resolved.year && (
        <FolderGrid
          items={resolved.year.months.map((m) => {
            if (isCentre) {
              const docCount = m.documentCount ?? 0;
              return {
                id: m.id,
                title: m.label,
                subtitle: `${docCount} document${docCount > 1 ? 's' : ''}`,
                icon: 'month' as const,
              };
            }
            const groupCount = m.companies.reduce((sum, c) => sum + c.subCompanies.length, 0);
            return {
              id: m.id,
              title: m.label,
              subtitle: `${groupCount} groupe${groupCount > 1 ? 's' : ''}`,
              icon: 'month' as const,
            };
          })}
          emptyTitle={`Aucun mois dans ${resolved.year.label}`}
          emptySubtitle={
            isCentre
              ? 'Ajoutez un mois pour y archiver vos documents.'
              : 'Ajoutez un mois pour y classer vos groupes.'
          }
          canManage={canManageStructure}
          onOpen={(id) => onNavigateLevel('month', id)}
          onRename={(id, current) => {
            setFolderInput(current);
            setFolderDialog({ kind: 'rename', targetType: 'month', itemId: id, initialValue: current });
          }}
          onDelete={(id, name) => setConfirmDeleteFolder({ targetType: 'month', id, name })}
          onCreate={openCreateChildDialog}
          createLabel="Ajouter un mois"
        />
      )}

      {(level === 'month' || level === 'company') && resolved.month && !isCentre && (
        <FolderGrid
          items={monthGroups.map((sc) => ({
            id: sc.id,
            title: sc.name,
            subtitle: `${sc.documentCount} document${sc.documentCount > 1 ? 's' : ''}`,
            icon: 'sub_company',
          }))}
          emptyTitle={`Aucun groupe en ${resolved.month.label}`}
          emptySubtitle="Créez un groupe pour pouvoir téléverser ou numériser des documents."
          canManage={canManageStructure}
          onOpen={(id) => onNavigateLevel('sub_company', id)}
          onRename={(id, current) => {
            setFolderInput(current);
            setFolderDialog({ kind: 'rename', targetType: 'sub_company', itemId: id, initialValue: current });
          }}
          onDelete={(id, name) => setConfirmDeleteFolder({ targetType: 'sub_company', id, name })}
          onCreate={openCreateChildDialog}
          createLabel="Créer un groupe"
        />
      )}

      {/* LEAF LEVEL: DOCUMENT EXPLORER (Assurance Groupe or Centre Mois) */}
      {isDocumentLeaf && (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filtrer par type"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-[13px] font-medium text-zinc-900 dark:text-zinc-100"
              >
                <option value="">Tous les types</option>
                {documentTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrer par format"
                value={formatFilter}
                onChange={(e) => setFormatFilter(e.target.value as '' | DocumentFormat)}
                className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-[13px] font-medium text-zinc-900 dark:text-zinc-100"
              >
                <option value="">Tous les formats</option>
                <option value="pdf">PDF</option>
                <option value="image">Images</option>
                <option value="text">Texte / Word</option>
              </select>

              <input
                type="text"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                placeholder="Filtrer par tag..."
                className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-[13px] font-medium text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
              />

              {selectedDocs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pl-2 ml-1 border-l border-zinc-300 dark:border-zinc-700">
                  <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 font-mono-tabular">
                    {selectedDocs.length} sélectionné{selectedDocs.length > 1 ? 's' : ''}
                  </span>
                  {canMoveCopy && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onSetClipboard({
                            mode: 'copy',
                            documents: selectedDocs.map((d) => ({
                              id: d.id,
                              title: d.title,
                              sourceSubCompanyId: d.subCompanyId,
                              sourceLabel: d.subCompanyName,
                            })),
                          });
                          onToast('info', `${selectedDocs.length} document(s) copié(s) dans le presse-papiers.`);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-300 dark:hover:bg-zinc-700 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copier</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSetClipboard({
                            mode: 'move',
                            documents: selectedDocs.map((d) => ({
                              id: d.id,
                              title: d.title,
                              sourceSubCompanyId: d.subCompanyId,
                              sourceLabel: d.subCompanyName,
                            })),
                          });
                          onToast('info', `${selectedDocs.length} document(s) coupé(s). Naviguez vers la destination pour coller.`);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-300 dark:hover:bg-zinc-700 cursor-pointer"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>Couper</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenMoveCopyModal('move', selectedDocs)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-300 dark:hover:bg-zinc-700 cursor-pointer"
                      >
                        <FolderInput className="w-3.5 h-3.5" />
                        <span>Déplacer vers...</span>
                      </button>
                    </>
                  )}
                  {canTrash && (
                    <button
                      type="button"
                      onClick={() => onTrashDocuments(selectedDocs)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300 hover:bg-red-200 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Corbeille</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Segmented View Toggle */}
            <div className="flex items-center gap-1 p-1 rounded-md bg-zinc-200/80 dark:bg-zinc-800 self-end sm:self-auto">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-white shadow-2xs'
                    : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Liste</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-white shadow-2xs'
                    : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                }`}
              >
                <Grid2x2 className="w-3.5 h-3.5" />
                <span>Grille</span>
              </button>
            </div>
          </div>

          {/* Empty state / Loading / List / Grid */}
          {loadingDocs ? (
            <div className="p-12 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700">
              Chargement des documents...
            </div>
          ) : documents.length === 0 ? (
            <div className="p-12 rounded-lg bg-white dark:bg-[#161920] border border-dashed border-zinc-400 dark:border-zinc-600 text-center space-y-4">
              <FileText className="w-10 h-10 mx-auto text-zinc-600 dark:text-zinc-400" />
              <div className="max-w-md mx-auto">
                <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                  {!typeFilter && !formatFilter
                    ? isCentre
                      ? 'Ce mois ne contient aucun document'
                      : 'Ce groupe ne contient aucun document'
                    : 'Aucun document ne correspond aux filtres actifs'}
                </h2>
              </div>
              {!typeFilter && !formatFilter && canUploadScan && leafSubCompanyId && (
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenUpload(leafSubCompanyId, pathLabel)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Téléverser un document</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPhysicalScanner(leafSubCompanyId, pathLabel)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Scanner</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenScanner(leafSubCompanyId, pathLabel)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Photo</span>
                  </button>
                </div>
              )}
            </div>
          ) : viewMode === 'list' ? (
            /* LIST VIEW */
            <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-zinc-100 dark:bg-zinc-800/80 border-b border-zinc-300 dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-zinc-200">
                      <th className="py-3 pl-4 pr-2 w-10">
                        <button
                          type="button"
                          onClick={toggleSelectAll}
                          aria-label="Tout sélectionner"
                          className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 cursor-pointer"
                        >
                          {allSelected ? <CheckSquare className="w-4 h-4 text-brand" /> : <Square className="w-4 h-4" />}
                        </button>
                      </th>
                      <SortableTh label="Nom du document" sortKey="title" currentKey={sortKey} dir={sortDir} onSort={toggleSort} />
                      <SortableTh label="Type" sortKey="type" currentKey={sortKey} dir={sortDir} onSort={toggleSort} />
                      <SortableTh label="Ajouté le" sortKey="createdAt" currentKey={sortKey} dir={sortDir} onSort={toggleSort} align="right" />
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                    {documents.map((doc) => {
                      const checked = selectedIds.includes(doc.id);
                      return (
                        <tr
                          key={doc.id}
                          onContextMenu={(e) => openContextMenu(e, doc)}
                          onDoubleClick={() => onPreviewDocument(doc)}
                          className={`transition-colors ${
                            checked
                              ? 'bg-brand-soft/60'
                              : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                          }`}
                        >
                          <td className="py-3.5 pl-4 pr-2">
                            <button
                              type="button"
                              onClick={() => toggleSelect(doc.id)}
                              aria-label={`Sélectionner ${doc.title}`}
                              className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 cursor-pointer"
                            >
                              {checked ? <CheckSquare className="w-4 h-4 text-brand" /> : <Square className="w-4 h-4" />}
                            </button>
                          </td>
                          <td className="py-3.5 px-3 max-w-[420px]">
                            <button
                              type="button"
                              onClick={() => onPreviewDocument(doc)}
                              className="flex items-center gap-2.5 text-left min-w-0 w-full cursor-pointer group"
                            >
                              {doc.format === 'image' ? (
                                <FileImage className="w-4 h-4 shrink-0 text-zinc-600 dark:text-zinc-400 group-hover:text-brand" />
                              ) : (
                                <FileText className="w-4 h-4 shrink-0 text-zinc-600 dark:text-zinc-400 group-hover:text-brand" />
                              )}
                              <div className="min-w-0 flex-1 flex items-center gap-2">
                                <p className="font-semibold text-zinc-950 dark:text-zinc-50 group-hover:text-brand truncate">
                                  {doc.title}
                                </p>
                                {doc.tags && doc.tags.length > 0 && (
                                  <div className="hidden md:flex items-center gap-1 shrink-0">
                                    {doc.tags.slice(0, 2).map((t) => (
                                      <span
                                        key={t.name}
                                        style={{ backgroundColor: `${t.color}20`, color: t.color, borderColor: `${t.color}50` }}
                                        className="px-1.5 py-0.5 rounded text-[10px] font-bold border truncate"
                                      >
                                        {t.name}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </button>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap text-[13px] font-bold" style={{ color: doc.documentTypeColor }}>
                            {doc.documentTypeLabel}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono-tabular text-[13px] font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                            {formatDateFr(doc.createdAt)}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onPreviewDocument(doc)}
                                title="Prévisualiser"
                                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {canDownload && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadDocument(doc).catch((e) => onToast('error', e?.message))
                                  }
                                  title="Télécharger"
                                  className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                                >
                                  <Download className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => openContextMenu(e, doc)}
                                title="Plus d’actions"
                                aria-label="Menu d’actions du document"
                                className="p-1.5 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <MoreHorizontal className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                pagination={pagination}
                onPageChange={(nextPage) => setPage(nextPage)}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  setPage(1);
                }}
              />
            </div>
          ) : (
            /* GRID VIEW */
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {documents.map((doc) => {
                  const checked = selectedIds.includes(doc.id);
                  return (
                    <article
                      key={doc.id}
                      onContextMenu={(e) => openContextMenu(e, doc)}
                      className={`rounded-lg bg-white dark:bg-[#161920] border overflow-hidden transition-colors flex flex-col ${
                        checked
                          ? 'border-brand ring-1 ring-inset'
                          : 'border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-500'
                      }`}
                    >
                      <div
                        onClick={() => onPreviewDocument(doc)}
                        className="relative h-40 border-b border-zinc-300 dark:border-zinc-700 overflow-hidden cursor-pointer"
                      >
                        <DocumentThumbnail doc={doc} />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelect(doc.id);
                          }}
                          aria-label={`Sélectionner ${doc.title}`}
                          className="absolute top-2.5 left-2.5 p-1 rounded bg-white/95 dark:bg-zinc-900/95 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                        >
                          {checked ? <CheckSquare className="w-4 h-4 text-brand" /> : <Square className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => openContextMenu(e, doc)}
                          aria-label="Actions"
                          className="absolute top-2.5 right-2.5 p-1 rounded bg-white/95 dark:bg-zinc-900/95 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                        <button
                          type="button"
                          onClick={() => onPreviewDocument(doc)}
                          className="text-left cursor-pointer space-y-1.5"
                        >
                          <h3 className="text-sm font-bold text-zinc-950 dark:text-zinc-50 line-clamp-2 hover:text-brand">
                            {doc.title}
                          </h3>
                          {doc.tags && doc.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {doc.tags.map((t) => (
                                <span
                                  key={t.name}
                                  style={{ backgroundColor: `${t.color}20`, color: t.color, borderColor: `${t.color}50` }}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-bold border"
                                >
                                  {t.name}
                                </span>
                              ))}
                            </div>
                          )}
                        </button>
                        <div className="pt-1 flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold truncate" style={{ color: doc.documentTypeColor }}>
                            {doc.documentTypeLabel}
                          </span>
                          <span className="font-mono-tabular font-medium text-zinc-700 dark:text-zinc-300 shrink-0">
                            {formatDateFr(doc.createdAt)}
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 overflow-hidden">
                <PaginationBar
                  pagination={pagination}
                  onPageChange={(nextPage) => setPage(nextPage)}
                  onPageSizeChange={(nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Right-click / ... Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 py-1.5 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-xl text-[13px] font-medium"
          role="menu"
        >
          <button
            type="button"
            onClick={() => {
              onPreviewDocument(contextMenu.doc);
              setContextMenu(null);
            }}
            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <Eye className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
            <span>Prévisualiser</span>
          </button>

          {canDownload && (
            <button
              type="button"
              onClick={() => {
                downloadDocument(contextMenu.doc).catch((e) => onToast('error', e?.message));
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Download className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
              <span>Télécharger</span>
            </button>
          )}

          {canShare && (
            <button
              type="button"
              onClick={() => {
                onShareDocument(contextMenu.doc);
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Share2 className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
              <span>Partager</span>
            </button>
          )}

          {canPrint && (
            <button
              type="button"
              onClick={() => {
                const targetDoc = contextMenu.doc;
                setContextMenu(null);
                onToast('info', 'Préparation de l’impression...');
                printDocument(targetDoc).catch((e) => onToast('error', e?.message));
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Printer className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
              <span>Imprimer</span>
            </button>
          )}

          {canMoveCopy && (
            <>
              <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
              <button
                type="button"
                onClick={() => {
                  onSetClipboard({
                    mode: 'copy',
                    documents: [
                      {
                        id: contextMenu.doc.id,
                        title: contextMenu.doc.title,
                        sourceSubCompanyId: contextMenu.doc.subCompanyId,
                        sourceLabel: contextMenu.doc.subCompanyName,
                      },
                    ],
                  });
                  onToast('info', `« ${contextMenu.doc.title} » copié dans le presse-papiers.`);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <Copy className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
                <span>Copier</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSetClipboard({
                    mode: 'move',
                    documents: [
                      {
                        id: contextMenu.doc.id,
                        title: contextMenu.doc.title,
                        sourceSubCompanyId: contextMenu.doc.subCompanyId,
                        sourceLabel: contextMenu.doc.subCompanyName,
                      },
                    ],
                  });
                  onToast('info', `« ${contextMenu.doc.title} » coupé. Ouvrez un groupe pour coller.`);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <Scissors className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
                <span>Couper</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenMoveCopyModal('move', [contextMenu.doc]);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <FolderInput className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
                <span>Déplacer vers...</span>
              </button>
            </>
          )}

          {canTrash && (
            <>
              <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
              <button
                type="button"
                onClick={() => {
                  onTrashDocuments([contextMenu.doc]);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Mettre à la corbeille</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Create / Rename folder dialog */}
      {folderDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              {folderDialog.kind === 'create'
                ? folderDialog.targetType === 'year'
                  ? 'Nouvelle année'
                  : folderDialog.targetType === 'month'
                    ? 'Ajouter un mois'
                    : folderDialog.targetType === 'company'
                      ? 'Nouvelle entreprise'
                      : 'Nouveau groupe'
                : 'Renommer le dossier'}
            </h3>

            {folderDialog.kind === 'create' && folderDialog.targetType === 'month' ? (
              <select
                value={monthChoice}
                onChange={(e) => setMonthChoice(Number(e.target.value))}
                className="w-full px-3 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
              >
                {FRENCH_MONTHS.map((m) => (
                  <option key={m.number} value={m.number}>
                    {m.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                autoFocus
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveFolderDialog();
                }}
                placeholder={
                  folderDialog.targetType === 'year'
                    ? `ex. ${folderDialog.initialValue || getSuggestedNextYear(resolved.classification?.years || [])}`
                    : folderDialog.targetType === 'company'
                      ? 'ex. Groupe Beta'
                      : 'ex. Agence Lyon'
                }
                className="w-full px-3 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
              />
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFolderDialog(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={savingFolder}
                onClick={handleSaveFolderDialog}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-60 cursor-pointer"
              >
                {savingFolder ? 'Enregistrement...' : 'Valider'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm folder deletion dialog */}
      {confirmDeleteFolder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Supprimer « {confirmDeleteFolder.name} » ?
            </h3>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Cette action supprimera ce dossier ainsi que les sous-dossiers et documents qu’il contient. Cette opération est irréversible.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteFolder(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleDeleteFolder}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer"
              >
                Supprimer définitivement
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SortableTh({
  label,
  sortKey,
  currentKey,
  dir,
  onSort,
  align = 'left',
}: {
  label: string;
  sortKey: SortKey;
  currentKey: SortKey;
  dir: 'asc' | 'desc';
  onSort: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = currentKey === sortKey;
  return (
    <th className={`py-3 px-3 whitespace-nowrap ${align === 'right' ? 'text-right' : 'text-left'}`}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 hover:text-zinc-950 dark:hover:text-white cursor-pointer ${
          active ? 'text-zinc-950 dark:text-white font-bold' : ''
        }`}
      >
        <span>{label}</span>
        {active && (dir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
      </button>
    </th>
  );
}

function FolderGrid({
  items,
  emptyTitle,
  emptySubtitle,
  canManage,
  onOpen,
  onRename,
  onDelete,
  onCreate,
  createLabel,
}: {
  items: Array<{ id: string; title: string; subtitle: string; icon: 'year' | 'month' | 'company' | 'sub_company' }>;
  emptyTitle: string;
  emptySubtitle: string;
  canManage: boolean;
  onOpen: (id: string) => void;
  onRename: (id: string, currentName: string) => void;
  onDelete: (id: string, name: string) => void;
  onCreate: () => void;
  createLabel: string;
}) {
  if (items.length === 0) {
    return (
      <div className="p-12 rounded-lg bg-white dark:bg-[#161920] border border-dashed border-zinc-400 dark:border-zinc-600 text-center space-y-3">
        <Folder className="w-9 h-9 mx-auto text-zinc-600 dark:text-zinc-400" />
        <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">{emptyTitle}</h2>
        {canManage && (
          <button
            type="button"
            onClick={onCreate}
            className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            <span>{createLabel}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      {items.map((item) => (
        <div
          key={item.id}
          onClick={() => onOpen(item.id)}
          className="group p-4 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-500 transition-colors cursor-pointer flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-3 min-w-0">
            <div className="p-2.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-brand shrink-0">
              {item.icon === 'year' && <Calendar className="w-5 h-5" />}
              {item.icon === 'month' && <Folder className="w-5 h-5" />}
              {item.icon === 'company' && <Building2 className="w-5 h-5" />}
              {item.icon === 'sub_company' && <Folder className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <p className="font-display text-sm font-bold text-zinc-950 dark:text-zinc-50 group-hover:text-brand truncate">
                {item.title}
              </p>
              <p className="text-xs font-mono-tabular font-medium text-zinc-700 dark:text-zinc-300 mt-0.5">
                {item.subtitle}
              </p>
            </div>
          </div>

          {canManage && (
            <div
              className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => onRename(item.id, item.title)}
                title="Renommer"
                className="p-1.5 rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDelete(item.id, item.title)}
                title="Supprimer"
                className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
