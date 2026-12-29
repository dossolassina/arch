import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Download,
  Edit2,
  FileSpreadsheet,
  Folder,
  FolderOpen,
  Link2,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Stethoscope,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CatalogAssuranceGroup,
  CatalogEntity,
  CatalogEntityType,
  GedClassification,
  GedSite,
  UserProfile,
} from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatDateFr } from '../lib/format.ts';
import { hasSubPermission } from '../lib/permissions.ts';

interface CatalogEntitiesViewProps {
  mode: CatalogEntityType;
  user: UserProfile;
  sites: GedSite[];
  classifications: GedClassification[];
  entities: CatalogEntity[];
  loading: boolean;
  onRefreshAll: () => Promise<void> | void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function CatalogEntitiesView({
  mode,
  user,
  sites,
  classifications,
  entities,
  loading,
  onRefreshAll,
  onToast,
}: CatalogEntitiesViewProps) {
  const isCentre = mode === 'centre';
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedAssuranceIds, setExpandedAssuranceIds] = useState<string[]>([]);

  // Create / Edit catalog entity modal state
  const [formDialog, setFormDialog] = useState<{
    mode: 'create' | 'edit';
    entity?: CatalogEntity;
  } | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [savingForm, setSavingForm] = useState(false);

  // Confirm delete entity (send to trash) modal state
  const [confirmDeleteEntity, setConfirmDeleteEntity] = useState<CatalogEntity | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Create / Edit group modal state (for Assurances)
  const [groupDialog, setGroupDialog] = useState<{
    mode: 'create' | 'edit';
    assurance: CatalogEntity;
    group?: CatalogAssuranceGroup;
  } | null>(null);
  const [groupNameInput, setGroupNameInput] = useState('');
  const [groupNotesInput, setGroupNotesInput] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);

  // Confirm delete group (send to trash) modal state
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<{
    assuranceName: string;
    group: CatalogAssuranceGroup;
  } | null>(null);
  const [deletingGroupBusy, setDeletingGroupBusy] = useState(false);

  // Link catalog entity(ies) to months modal state
  const [linkDialogEntities, setLinkDialogEntities] = useState<CatalogEntity[] | null>(null);
  const [selectedMonthIds, setSelectedMonthIds] = useState<string[]>([]);
  const [includeGroupsOnLink, setIncludeGroupsOnLink] = useState(true);
  const [siteFilterId, setSiteFilterId] = useState<string>('');
  const [clsFilterId, setClsFilterId] = useState<string>('');
  const [linkingBusy, setLinkingBusy] = useState(false);

  // Link assurance group(s) directly to existing assurance folders across months
  const [linkGroupsDialog, setLinkGroupsDialog] = useState<{
    assurance: CatalogEntity;
    groups: CatalogAssuranceGroup[];
  } | null>(null);
  const [selectedCompanyIds, setSelectedCompanyIds] = useState<string[]>([]);
  const [linkingGroupsBusy, setLinkingGroupsBusy] = useState(false);

  // CSV Import modal state
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvExporting, setCsvExporting] = useState(false);
  const [csvDownloadingTemplate, setCsvDownloadingTemplate] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvReport, setCsvReport] = useState<{
    totalRows: number;
    createdEntities: number;
    createdGroups: number;
    skippedDuplicates: number;
    skippedGroupsNoPermission: number;
    rejected: Array<{ lineNumber: number; reason: string }>;
    totalRejected: number;
  } | null>(null);

  const canManageCatalogEntities = hasSubPermission(user, 'manageCatalog', 'catalogManage');
  const canManageCatalogGroups = hasSubPermission(user, 'manageCatalog', 'catalogGroups');
  const canLinkCatalog = hasSubPermission(user, 'manageCatalog', 'catalogLink');
  const canImportCatalogCsv = hasSubPermission(user, 'manageCatalog', 'catalogImportCsv');
  const canExportCatalogCsv = hasSubPermission(user, 'manageCatalog', 'catalogExportCsv');
  const canDeleteCatalog = hasSubPermission(user, 'manageCatalog', 'catalogDelete');
  const canDeleteCatalogGroup = canManageCatalogGroups && canDeleteCatalog;
  const canSelectRows = canLinkCatalog;

  useEffect(() => {
    setSelectedIds([]);
    setSearchQuery('');
    setCsvModalOpen(false);
    setCsvFile(null);
    setCsvError(null);
    setCsvReport(null);
  }, [mode]);

  useEffect(() => {
    if (isCentre || entities.length === 0) return;
    setExpandedAssuranceIds((prev) => (prev.length > 0 ? prev : [entities[0].id]));
  }, [isCentre, entities]);

  const filteredEntities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entities;
    return entities.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.notes && item.notes.toLowerCase().includes(q)) ||
        (!isCentre &&
          (item.groups || []).some(
            (g) => g.name.toLowerCase().includes(q) || (g.notes && g.notes.toLowerCase().includes(q))
          ))
    );
  }, [entities, searchQuery, isCentre]);

  const selectedEntities = useMemo(
    () => entities.filter((e) => selectedIds.includes(e.id)),
    [entities, selectedIds]
  );
  const allFilteredSelected =
    filteredEntities.length > 0 && filteredEntities.every((e) => selectedIds.includes(e.id));

  const toggleExpandAssurance = (id: string) => {
    setExpandedAssuranceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      const visibleSet = new Set(filteredEntities.map((e) => e.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...filteredEntities.map((e) => e.id)]);
      setSelectedIds(Array.from(merged));
    }
  };

  const openCreateModal = () => {
    setNameInput('');
    setNotesInput('');
    setFormDialog({ mode: 'create' });
  };

  const openCsvModal = () => {
    setCsvFile(null);
    setCsvError(null);
    setCsvReport(null);
    setCsvModalOpen(true);
  };

  const handleDownloadCsvTemplate = async () => {
    if (csvDownloadingTemplate) return;
    setCsvDownloadingTemplate(true);
    try {
      const { blob, filename } = await api.downloadCatalogCsvTemplate(mode);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || (isCentre ? 'modele-centres-cliniques.csv' : 'modele-assurances-groupes.csv');
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      onToast('success', 'Modèle CSV téléchargé.');
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de télécharger le modèle CSV.');
    } finally {
      setCsvDownloadingTemplate(false);
    }
  };

  const handleSelectCsvFile = (file: File | null) => {
    setCsvError(null);
    setCsvReport(null);
    if (!file) {
      setCsvFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setCsvFile(null);
      setCsvError('Format non autorisé : veuillez sélectionner un fichier .csv.');
      return;
    }
    if (file.size === 0) {
      setCsvFile(null);
      setCsvError('Le fichier sélectionné est vide.');
      return;
    }
    if (file.size > 1024 * 1024) {
      setCsvFile(null);
      setCsvError('Le fichier dépasse la taille maximale autorisée (1 Mo).');
      return;
    }
    setCsvFile(file);
  };

  const handleImportCsvSubmit = async () => {
    if (!csvFile || csvImporting) return;
    setCsvImporting(true);
    setCsvError(null);
    setCsvReport(null);
    try {
      const res = await api.importCatalogCsv(mode, csvFile);
      setCsvReport({
        totalRows: res.totalRows,
        createdEntities: res.createdEntities,
        createdGroups: res.createdGroups,
        skippedDuplicates: res.skippedDuplicates,
        skippedGroupsNoPermission: res.skippedGroupsNoPermission,
        rejected: res.rejected,
        totalRejected: res.totalRejected,
      });
      if (res.createdEntities > 0 || res.createdGroups > 0) {
        const parts: string[] = [];
        if (res.createdEntities > 0) {
          parts.push(
            isCentre
              ? `${res.createdEntities} centre${res.createdEntities > 1 ? 's' : ''}`
              : `${res.createdEntities} assurance${res.createdEntities > 1 ? 's' : ''}`
          );
        }
        if (!isCentre && res.createdGroups > 0) {
          parts.push(`${res.createdGroups} groupe${res.createdGroups > 1 ? 's' : ''}`);
        }
        onToast('success', `Import CSV terminé : ${parts.join(' et ')} ajouté(s).`);
        await onRefreshAll();
      } else if (res.totalRejected > 0) {
        onToast('error', `Aucune ligne importée (${res.totalRejected} ligne(s) rejetée(s)).`);
      } else {
        onToast('info', 'Tous les éléments du fichier CSV existent déjà dans la liste.');
      }
      setCsvFile(null);
      if (csvFileInputRef.current) csvFileInputRef.current.value = '';
    } catch (err: any) {
      const msg = err?.message || 'Erreur lors de l’importation CSV.';
      setCsvError(msg);
      onToast('error', msg);
    } finally {
      setCsvImporting(false);
    }
  };

  const openEditModal = (entity: CatalogEntity) => {
    setNameInput(entity.name);
    setNotesInput(entity.notes || '');
    setFormDialog({ mode: 'edit', entity });
  };

  const handleSaveForm = async () => {
    const isCreate = formDialog?.mode === 'create';
    const trimmed = isCreate ? nameInput.trim().toLocaleUpperCase('fr-FR') : nameInput.trim();
    if (trimmed.length < 2) {
      onToast('error', 'Le nom doit contenir au moins 2 caractères.');
      return;
    }
    setSavingForm(true);
    try {
      if (formDialog?.mode === 'edit' && formDialog.entity) {
        await api.updateCatalogEntity(formDialog.entity.id, {
          name: trimmed,
          notes: notesInput.trim(),
        });
        onToast('success', `${isCentre ? 'Centre' : 'Assurance'} « ${trimmed} » mis à jour.`);
      } else {
        const res = await api.createCatalogEntity({
          entityType: mode,
          name: trimmed,
          notes: notesInput.trim(),
        });
        if (!isCentre && res.entity?.id) {
          setExpandedAssuranceIds((prev) => (prev.includes(res.entity.id) ? prev : [...prev, res.entity.id]));
        }
        onToast('success', `${isCentre ? 'Centre' : 'Assurance'} « ${trimmed} » ajouté(e) à la liste.`);
      }
      setFormDialog(null);
      await onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Enregistrement impossible.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!confirmDeleteEntity) return;
    setDeletingBusy(true);
    try {
      await api.deleteCatalogEntity(confirmDeleteEntity.id);
      onToast('info', `« ${confirmDeleteEntity.name} » envoyé(e) dans la corbeille.`);
      setSelectedIds((prev) => prev.filter((id) => id !== confirmDeleteEntity.id));
      setExpandedAssuranceIds((prev) => prev.filter((id) => id !== confirmDeleteEntity.id));
      setConfirmDeleteEntity(null);
      await onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    } finally {
      setDeletingBusy(false);
    }
  };

  // Group CRUD handlers inside each Assurance
  const openCreateGroupModal = (assurance: CatalogEntity) => {
    setGroupNameInput('');
    setGroupNotesInput('');
    setGroupDialog({ mode: 'create', assurance });
  };

  const openEditGroupModal = (assurance: CatalogEntity, group: CatalogAssuranceGroup) => {
    setGroupNameInput(group.name);
    setGroupNotesInput(group.notes || '');
    setGroupDialog({ mode: 'edit', assurance, group });
  };

  const handleSaveGroup = async () => {
    if (!groupDialog) return;
    const trimmed = groupNameInput.trim();
    if (trimmed.length < 2) {
      onToast('error', 'Le nom du groupe doit contenir au moins 2 caractères.');
      return;
    }
    setSavingGroup(true);
    try {
      if (groupDialog.mode === 'edit' && groupDialog.group) {
        await api.updateCatalogAssuranceGroup(groupDialog.group.id, {
          name: trimmed,
          notes: groupNotesInput.trim(),
        });
        onToast('success', `Groupe « ${trimmed} » mis à jour.`);
      } else {
        await api.createCatalogAssuranceGroup(groupDialog.assurance.id, {
          name: trimmed,
          notes: groupNotesInput.trim(),
        });
        onToast('success', `Groupe « ${trimmed} » ajouté à « ${groupDialog.assurance.name} ».`);
      }
      setGroupDialog(null);
      await onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Enregistrement du groupe impossible.');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleDeleteGroupConfirm = async () => {
    if (!confirmDeleteGroup) return;
    setDeletingGroupBusy(true);
    try {
      await api.deleteCatalogAssuranceGroup(confirmDeleteGroup.group.id);
      onToast('info', `Groupe « ${confirmDeleteGroup.group.name} » envoyé dans la corbeille.`);
      setConfirmDeleteGroup(null);
      await onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression du groupe impossible.');
    } finally {
      setDeletingGroupBusy(false);
    }
  };

  // Matching accessible classeurs for linking (type must match mode: 'assurance' | 'centre')
  const matchingClassifications = useMemo(
    () => classifications.filter((c) => c.type === mode),
    [classifications, mode]
  );

  const matchingSites = useMemo(() => {
    const siteIds = new Set(matchingClassifications.map((c) => c.siteId));
    return sites.filter((s) => siteIds.has(s.id));
  }, [sites, matchingClassifications]);

  const visibleLinkClassifications = useMemo(() => {
    let list = matchingClassifications;
    if (siteFilterId) list = list.filter((c) => c.siteId === siteFilterId);
    if (clsFilterId) list = list.filter((c) => c.id === clsFilterId);
    return list;
  }, [matchingClassifications, siteFilterId, clsFilterId]);

  const openLinkDialog = (targets: CatalogEntity[]) => {
    if (targets.length === 0) return;
    setLinkDialogEntities(targets);
    setSelectedMonthIds([]);
    setIncludeGroupsOnLink(true);
    setSiteFilterId('');
    setClsFilterId('');
  };

  const openLinkGroupsDialog = (assurance: CatalogEntity, groups: CatalogAssuranceGroup[]) => {
    if (groups.length === 0) return;
    setLinkGroupsDialog({ assurance, groups });
    setSelectedCompanyIds([]);
  };

  const isEntityInMonth = (entityName: string, month: GedClassification['years'][number]['months'][number]) => {
    const norm = entityName.trim().toLowerCase();
    if (isCentre) {
      return month.companies.some((co) =>
        co.subCompanies.some((sc) => sc.name.trim().toLowerCase() === norm)
      );
    }
    return month.companies.some((co) => co.name.trim().toLowerCase() === norm);
  };

  const toggleMonthId = (monthId: string) => {
    setSelectedMonthIds((prev) =>
      prev.includes(monthId) ? prev.filter((id) => id !== monthId) : [...prev, monthId]
    );
  };

  const toggleAllMonthsInYear = (monthIds: string[]) => {
    if (monthIds.length === 0) return;
    const allChecked = monthIds.every((id) => selectedMonthIds.includes(id));
    if (allChecked) {
      const set = new Set(monthIds);
      setSelectedMonthIds((prev) => prev.filter((id) => !set.has(id)));
    } else {
      setSelectedMonthIds((prev) => Array.from(new Set([...prev, ...monthIds])));
    }
  };

  const handleLinkSubmit = async () => {
    if (!linkDialogEntities || linkDialogEntities.length === 0 || selectedMonthIds.length === 0) return;
    setLinkingBusy(true);
    try {
      const res = await api.linkCatalogEntitiesToMonths({
        entityType: mode,
        entityIds: linkDialogEntities.map((e) => e.id),
        monthIds: selectedMonthIds,
        includeGroups: !isCentre && includeGroupsOnLink,
      });
      const grpCount = res.groupsLinkedCount ?? 0;
      if (res.linkedCount > 0 || grpCount > 0) {
        const parts: string[] = [];
        if (res.linkedCount > 0) {
          parts.push(`${res.linkedCount} liaison${res.linkedCount > 1 ? 's créées' : ' créée'}`);
        }
        if (grpCount > 0) {
          parts.push(`${grpCount} groupe${grpCount > 1 ? 's propagés' : ' propagé'}`);
        }
        onToast(
          'success',
          `${parts.join(' et ')}${
            res.skippedCount > 0 ? ` (${res.skippedCount} déjà présente${res.skippedCount > 1 ? 's' : ''})` : ''
          }.`
        );
      } else {
        onToast('info', 'Toutes les liaisons sélectionnées existaient déjà dans ces mois.');
      }
      setLinkDialogEntities(null);
      setSelectedIds([]);
      await onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de lier aux mois sélectionnés.');
    } finally {
      setLinkingBusy(false);
    }
  };

  // Existing Assurance company occurrences in accessible classeurs (for linking groups into existing months)
  const existingAssuranceOccurrences = useMemo(() => {
    if (!linkGroupsDialog) return [];
    const targetNameNorm = linkGroupsDialog.assurance.name.trim().toLowerCase();
    const list: Array<{
      companyId: string;
      siteName: string;
      classificationName: string;
      yearLabel: string;
      monthLabel: string;
      existingGroupNames: Set<string>;
    }> = [];

    for (const cls of classifications) {
      if (cls.type !== 'assurance') continue;
      for (const year of cls.years) {
        for (const month of year.months) {
          for (const co of month.companies) {
            if (co.name.trim().toLowerCase() !== targetNameNorm) continue;
            list.push({
              companyId: co.id,
              siteName: cls.siteName || '',
              classificationName: cls.name,
              yearLabel: year.label,
              monthLabel: month.label,
              existingGroupNames: new Set(co.subCompanies.map((sc) => sc.name.trim().toLowerCase())),
            });
          }
        }
      }
    }
    return list;
  }, [linkGroupsDialog, classifications]);

  const handleLinkGroupsSubmit = async () => {
    if (!linkGroupsDialog || selectedCompanyIds.length === 0) return;
    setLinkingGroupsBusy(true);
    try {
      const res = await api.linkCatalogGroupsToCompanies(linkGroupsDialog.assurance.id, {
        groupIds: linkGroupsDialog.groups.map((g) => g.id),
        companyIds: selectedCompanyIds,
      });
      if (res.linkedCount > 0) {
        onToast(
          'success',
          `${res.linkedCount} groupe${res.linkedCount > 1 ? 's ajoutés' : ' ajouté'} aux dossiers mensuels.`
        );
      } else {
        onToast('info', 'Ces groupes existaient déjà dans les dossiers sélectionnés.');
      }
      setLinkGroupsDialog(null);
      setSelectedCompanyIds([]);
      await onRefreshAll();
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de lier les groupes.');
    } finally {
      setLinkingGroupsBusy(false);
    }
  };

  const totalActiveLinks = useMemo(
    () => entities.reduce((sum, item) => sum + item.linkedMonthCount, 0),
    [entities]
  );

  const totalCatalogGroups = useMemo(
    () => (isCentre ? 0 : entities.reduce((sum, item) => sum + (item.groups?.length ?? 0), 0)),
    [entities, isCentre]
  );

  const selectedDialogGroupCount = useMemo(() => {
    if (!linkDialogEntities || isCentre) return 0;
    return linkDialogEntities.reduce((sum, item) => sum + (item.groups?.length ?? 0), 0);
  }, [linkDialogEntities, isCentre]);

  const handleExportCsv = async () => {
    if (csvExporting) return;
    setCsvExporting(true);
    try {
      const { blob, filename } = await api.exportCatalogCsv(mode);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || (isCentre ? 'export-centres.csv' : 'export-assurances-groupes.csv');
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(
        'success',
        isCentre ? 'Export CSV des centres téléchargé.' : 'Export CSV des assurances et groupes téléchargé.'
      );
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible d’exporter le fichier CSV.');
    } finally {
      setCsvExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-md bg-brand-soft text-brand shrink-0">
              {isCentre ? <Stethoscope className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
              {isCentre ? 'Centres & Cliniques' : 'Assurances & Groupes'}
            </h1>
          </div>
          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            {isCentre
              ? 'Référentiel des centres de soins réutilisable d’un mois à l’autre sans ressaisie.'
              : 'Référentiel des assurances et de leurs groupes associés, réutilisable d’un mois à l’autre sans ressaisie.'}
          </p>
        </div>

        {(canLinkCatalog || canManageCatalogEntities || canImportCatalogCsv || canExportCatalogCsv) && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {selectedEntities.length > 0 && canLinkCatalog && (
              <button
                type="button"
                onClick={() => openLinkDialog(selectedEntities)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-semibold border border-brand text-brand bg-brand-soft cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-4 h-4" />
                <span>Lier aux mois ({selectedEntities.length})</span>
              </button>
            )}
            {canExportCatalogCsv && (
              <button
                type="button"
                disabled={csvExporting}
                onClick={handleExportCsv}
                title={
                  isCentre
                    ? 'Exporter les centres & cliniques (CSV)'
                    : 'Exporter les assurances & groupes (CSV)'
                }
                aria-label={
                  isCentre
                    ? 'Exporter la liste des centres et cliniques au format CSV'
                    : 'Exporter la liste des assurances et groupes au format CSV'
                }
                className="h-9 w-9 inline-flex items-center justify-center rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-[#161920] text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Download className="w-4 h-4 text-brand" />
              </button>
            )}
            {canImportCatalogCsv && (
              <button
                type="button"
                onClick={openCsvModal}
                title={
                  isCentre
                    ? 'Importer des centres & cliniques (CSV)'
                    : 'Importer des assurances & groupes (CSV)'
                }
                aria-label={
                  isCentre
                    ? 'Importer la liste des centres et cliniques au format CSV'
                    : 'Importer la liste des assurances et groupes au format CSV'
                }
                className="h-9 w-9 inline-flex items-center justify-center rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-[#161920] text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
              >
                <FileSpreadsheet className="w-4 h-4 text-brand" />
              </button>
            )}
            {canManageCatalogEntities && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{isCentre ? 'Nouveau centre' : 'Nouvelle assurance'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filter & Summary Bar */}
      <div className="p-4 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-600 dark:text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isCentre
                ? 'Rechercher un centre (ex. PISAM Cocody, Polyclinique Farah)...'
                : 'Rechercher une assurance ou un groupe (ex. NSIA Assurances, Agence Plateau)...'
            }
            className="w-full h-9 pl-9 pr-8 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-sm text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Effacer la recherche"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <p className="text-xs font-mono-tabular font-semibold text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
          {entities.length}{' '}
          {isCentre
            ? entities.length > 1
              ? 'centres enregistrés'
              : 'centre enregistré'
            : entities.length > 1
              ? 'assurances enregistrées'
              : 'assurance enregistrée'}
          {!isCentre && ` · ${totalCatalogGroups} groupe${totalCatalogGroups > 1 ? 's' : ''}`} ·{' '}
          {totalActiveLinks} liaison{totalActiveLinks > 1 ? 's' : ''} mensuelle{totalActiveLinks > 1 ? 's' : ''}
        </p>
      </div>

      {/* Main Catalog Table */}
      <div className="rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Chargement de la liste...
          </div>
        ) : filteredEntities.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            {isCentre ? (
              <Stethoscope className="w-9 h-9 mx-auto text-zinc-500 dark:text-zinc-400" />
            ) : (
              <ShieldCheck className="w-9 h-9 mx-auto text-zinc-500 dark:text-zinc-400" />
            )}
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              {searchQuery
                ? 'Aucun résultat pour cette recherche'
                : isCentre
                  ? 'Aucun centre enregistré dans la liste'
                  : 'Aucune assurance enregistrée dans la liste'}
            </h2>
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 max-w-md mx-auto">
              {isCentre
                ? 'Ajoutez vos cliniques et centres de soins partenaires pour les lier en un clic aux mois de vos classeurs.'
                : 'Ajoutez vos compagnies d’assurance et leurs groupes pour les lier en un clic aux mois de vos classeurs.'}
            </p>
            {canManageCatalogEntities && !searchQuery && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isCentre ? 'Ajouter un centre' : 'Ajouter une assurance'}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-zinc-100 dark:bg-zinc-800/80 border-b border-zinc-300 dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-zinc-200">
                  {canSelectRows && (
                    <th className="py-3 pl-4 pr-2 w-10">
                      <button
                        type="button"
                        onClick={toggleSelectAll}
                        aria-label="Tout sélectionner"
                        className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 cursor-pointer"
                      >
                        {allFilteredSelected ? (
                          <CheckSquare className="w-4 h-4 text-brand" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </th>
                  )}
                  <th className="py-3 px-4">{isCentre ? 'Nom du centre' : 'Nom de l’assurance'}</th>
                  <th className="py-3 px-4">Précisions / Localisation</th>
                  {!isCentre && <th className="py-3 px-4 text-right">Groupes</th>}
                  <th className="py-3 px-4 text-right">Mois liés</th>
                  <th className="py-3 px-4 text-right">Ajouté le</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
                {filteredEntities.map((item) => {
                  const checked = selectedIds.includes(item.id);
                  const isExpanded = !isCentre && expandedAssuranceIds.includes(item.id);
                  const groups = item.groups || [];
                  const colSpan = (canSelectRows ? 1 : 0) + (isCentre ? 5 : 6);

                  return (
                    <Fragment key={item.id}>
                      <tr
                        className={`hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition-colors ${
                          checked ? 'bg-brand-soft/40' : ''
                        }`}
                      >
                        {canSelectRows && (
                          <td className="py-3 pl-4 pr-2">
                            <button
                              type="button"
                              onClick={() => toggleSelectId(item.id)}
                              aria-label={`Sélectionner ${item.name}`}
                              className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 cursor-pointer"
                            >
                              {checked ? (
                                <CheckSquare className="w-4 h-4 text-brand" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                          </td>
                        )}
                        <td className="py-3 px-4 font-semibold text-zinc-950 dark:text-zinc-50 whitespace-nowrap">
                          {!isCentre ? (
                            <button
                              type="button"
                              onClick={() => toggleExpandAssurance(item.id)}
                              className="inline-flex items-center gap-2 text-left hover:text-brand cursor-pointer"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-zinc-500 shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                              )}
                              <span>{item.name}</span>
                            </button>
                          ) : (
                            item.name
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          {item.notes || '—'}
                        </td>
                        {!isCentre && (
                          <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleExpandAssurance(item.id)}
                              className="text-brand hover:underline cursor-pointer"
                            >
                              {groups.length} groupe{groups.length > 1 ? 's' : ''}
                            </button>
                          </td>
                        )}
                        <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                          {item.linkedMonthCount} mois
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-xs text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {formatDateFr(item.createdAt)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {!isCentre && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!isExpanded || !canManageCatalogGroups) toggleExpandAssurance(item.id);
                                  else openCreateGroupModal(item);
                                }}
                                title={
                                  isExpanded && canManageCatalogGroups
                                    ? 'Ajouter un groupe'
                                    : isExpanded
                                      ? 'Masquer les groupes'
                                      : 'Afficher les groupes'
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 hover:border-brand hover:text-brand cursor-pointer whitespace-nowrap"
                              >
                                <Folder className="w-3.5 h-3.5" />
                                <span>{isExpanded ? 'Groupes' : `Groupes (${groups.length})`}</span>
                              </button>
                            )}
                            {canLinkCatalog && (
                              <button
                                type="button"
                                onClick={() => openLinkDialog([item])}
                                title="Lier aux mois"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 hover:border-brand hover:text-brand cursor-pointer whitespace-nowrap"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                <span>Lier aux mois</span>
                              </button>
                            )}
                            {canManageCatalogEntities && (
                              <button
                                type="button"
                                onClick={() => openEditModal(item)}
                                title="Modifier"
                                aria-label={`Modifier ${item.name}`}
                                className="p-1.5 rounded-md text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                            )}
                            {canDeleteCatalog && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEntity(item)}
                                title="Mettre à la corbeille"
                                aria-label={`Mettre ${item.name} à la corbeille`}
                                className="p-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-zinc-50/80 dark:bg-zinc-900/45">
                          <td colSpan={colSpan} className="px-6 py-4">
                            <div className="space-y-3 pl-4">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-xs font-bold text-zinc-800 dark:text-zinc-200">
                                  <Folder className="w-4 h-4 text-brand shrink-0" />
                                  <span>Groupes de « {item.name} »</span>
                                  <span className="font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400">
                                    · {groups.length} enregistré{groups.length > 1 ? 's' : ''}
                                  </span>
                                </div>

                                {(canLinkCatalog || canManageCatalogGroups) && (
                                  <div className="flex flex-wrap items-center gap-2">
                                    {canLinkCatalog && groups.length > 0 && item.linkedMonthCount > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => openLinkGroupsDialog(item, groups)}
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 hover:border-brand hover:text-brand cursor-pointer whitespace-nowrap"
                                      >
                                        <Link2 className="w-3.5 h-3.5" />
                                        <span>Appliquer tous les groupes aux mois existants</span>
                                      </button>
                                    )}
                                    {canManageCatalogGroups && (
                                      <button
                                        type="button"
                                        onClick={() => openCreateGroupModal(item)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-white bg-brand cursor-pointer whitespace-nowrap"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Ajouter un groupe</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>

                              {groups.length === 0 ? (
                                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 py-2">
                                  Aucun groupe défini pour cette assurance. Ajoutez des groupes (ex. Agence Plateau, Entreprises) pour les créer automatiquement lors des liaisons mensuelles.
                                </p>
                              ) : (
                                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-b border-zinc-200 dark:border-zinc-800">
                                  {groups.map((grp) => (
                                    <div
                                      key={grp.id}
                                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2 text-xs">
                                          <span className="font-semibold text-zinc-950 dark:text-zinc-50">
                                            {grp.name}
                                          </span>
                                          {grp.notes && (
                                            <>
                                              <span className="text-zinc-400" aria-hidden="true">
                                                ·
                                              </span>
                                              <span className="text-zinc-600 dark:text-zinc-400">{grp.notes}</span>
                                            </>
                                          )}
                                          <span className="text-zinc-400" aria-hidden="true">
                                            ·
                                          </span>
                                          <span className="font-mono-tabular text-zinc-700 dark:text-zinc-300">
                                            {grp.linkedCompanyCount} mois actif{grp.linkedCompanyCount > 1 ? 's' : ''}
                                          </span>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-1.5 shrink-0">
                                        {canLinkCatalog && item.linkedMonthCount > 0 && (
                                          <button
                                            type="button"
                                            onClick={() => openLinkGroupsDialog(item, [grp])}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 hover:border-brand hover:text-brand cursor-pointer whitespace-nowrap"
                                          >
                                            <Link2 className="w-3 h-3" />
                                            <span>Lier aux mois existants</span>
                                          </button>
                                        )}
                                        {canManageCatalogGroups && (
                                          <button
                                            type="button"
                                            onClick={() => openEditGroupModal(item, grp)}
                                            title="Modifier le groupe"
                                            aria-label={`Modifier le groupe ${grp.name}`}
                                            className="p-1.5 rounded-md text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                                          >
                                            <Edit2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                        {canDeleteCatalogGroup && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setConfirmDeleteGroup({ assuranceName: item.name, group: grp })
                                            }
                                            title="Mettre à la corbeille"
                                            aria-label={`Mettre le groupe ${grp.name} à la corbeille`}
                                            className="p-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Catalog Entity Modal */}
      {formDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              {formDialog.mode === 'edit'
                ? isCentre
                  ? 'Modifier le centre'
                  : 'Modifier l’assurance'
                : isCentre
                  ? 'Nouveau centre dans la liste'
                  : 'Nouvelle assurance dans la liste'}
            </h3>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-zinc-800 dark:text-zinc-200 mb-1">
                  {isCentre ? 'Nom du centre / clinique' : 'Nom de la compagnie d’assurance'}
                </label>
                <input
                  type="text"
                  autoFocus
                  value={nameInput}
                  onChange={(e) =>
                    setNameInput(
                      formDialog.mode === 'create'
                        ? e.target.value.toLocaleUpperCase('fr-FR')
                        : e.target.value
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveForm();
                  }}
                  placeholder={
                    isCentre
                      ? 'EX. HÔPITAL MÈRE-ENFANT DE BINGERVILLE'
                      : 'EX. SUNU ASSURANCES, AXA CÔTE D’IVOIRE'
                  }
                  className={`w-full px-3 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50 ${
                    formDialog.mode === 'create' ? 'uppercase' : ''
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-800 dark:text-zinc-200 mb-1">
                  Précisions / Adresse (optionnel)
                </label>
                <input
                  type="text"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveForm();
                  }}
                  placeholder={
                    isCentre
                      ? 'ex. Cocody Riviera 2, Abidjan'
                      : 'ex. Immeuble NSIA, Plateau Abidjan'
                  }
                  className="w-full px-3 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormDialog(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={savingForm}
                onClick={handleSaveForm}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-60 cursor-pointer"
              >
                {savingForm ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Group inside Assurance Modal */}
      {groupDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <div>
              <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                {groupDialog.mode === 'edit' ? 'Modifier le groupe' : 'Nouveau groupe'}
              </h3>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mt-0.5">
                Assurance : <strong className="text-zinc-900 dark:text-zinc-100">{groupDialog.assurance.name}</strong>
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-zinc-800 dark:text-zinc-200 mb-1">
                  Nom du groupe
                </label>
                <input
                  type="text"
                  autoFocus
                  value={groupNameInput}
                  onChange={(e) => setGroupNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveGroup();
                  }}
                  placeholder="ex. Agence Cocody, Entreprises Zone Industrielle"
                  className="w-full px-3 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-800 dark:text-zinc-200 mb-1">
                  Précisions (optionnel)
                </label>
                <input
                  type="text"
                  value={groupNotesInput}
                  onChange={(e) => setGroupNotesInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveGroup();
                  }}
                  placeholder="ex. Contrats collectifs ou secteur géographique"
                  className="w-full px-3 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setGroupDialog(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={savingGroup}
                onClick={handleSaveGroup}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-60 cursor-pointer"
              >
                {savingGroup ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Entity (to Trash) Modal */}
      {confirmDeleteEntity && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Envoyer « {confirmDeleteEntity.name} » à la corbeille ?
            </h3>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Cet élément sera retiré de la liste réutilisable et conservé dans la corbeille pendant 30 jours. Les dossiers déjà créés dans les mois restent intacts.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteEntity(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={handleDeleteConfirm}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {deletingBusy ? 'Suppression...' : 'Mettre à la corbeille'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Group (to Trash) Modal */}
      {confirmDeleteGroup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Envoyer le groupe « {confirmDeleteGroup.group.name} » à la corbeille ?
            </h3>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Ce groupe sera retiré du référentiel de « {confirmDeleteGroup.assuranceName} » et conservé dans la corbeille pendant 30 jours. Les dossiers existants dans les mois restent intacts.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteGroup(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deletingGroupBusy}
                onClick={handleDeleteGroupConfirm}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {deletingGroupBusy ? 'Suppression...' : 'Mettre à la corbeille'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Link Catalog Entity(ies) to Months Modal */}
      {linkDialogEntities && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-xl flex flex-col max-h-[88vh]">
            <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-4 shrink-0">
              <div>
                <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                  Lier à un ou plusieurs mois
                </h3>
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mt-0.5">
                  Éléments sélectionnés :{' '}
                  <strong className="text-zinc-900 dark:text-zinc-100">
                    {linkDialogEntities.map((e) => e.name).join(', ')}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLinkDialogEntities(null)}
                aria-label="Fermer"
                className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isCentre && selectedDialogGroupCount > 0 && (
              <div className="px-6 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-brand-soft/40 shrink-0">
                <button
                  type="button"
                  onClick={() => setIncludeGroupsOnLink((v) => !v)}
                  className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer"
                >
                  {includeGroupsOnLink ? (
                    <CheckSquare className="w-4 h-4 text-brand shrink-0" />
                  ) : (
                    <Square className="w-4 h-4 text-zinc-500 shrink-0" />
                  )}
                  <span>
                    Inclure automatiquement les groupes associés ({selectedDialogGroupCount} groupe
                    {selectedDialogGroupCount > 1 ? 's' : ''}) dans chaque mois lié
                  </span>
                </button>
              </div>
            )}

            {matchingClassifications.length > 0 && (
              <div className="px-6 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
                <select
                  value={siteFilterId}
                  onChange={(e) => {
                    setSiteFilterId(e.target.value);
                    setClsFilterId('');
                  }}
                  className="w-full h-9 px-3 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold text-zinc-900 dark:text-zinc-100"
                >
                  <option value="">Tous les sites ({matchingSites.length})</option>
                  {matchingSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={clsFilterId}
                  onChange={(e) => setClsFilterId(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold text-zinc-900 dark:text-zinc-100"
                >
                  <option value="">
                    Tous les classeurs {isCentre ? 'Centre' : 'Assurance'}
                  </option>
                  {matchingClassifications
                    .filter((c) => !siteFilterId || c.siteId === siteFilterId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.siteName ? `${c.siteName} · ${c.name}` : c.name}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {matchingClassifications.length === 0 ? (
                <div className="p-8 text-center rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 space-y-2">
                  <FolderOpen className="w-8 h-8 mx-auto text-zinc-500 dark:text-zinc-400" />
                  <p className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                    Aucun classeur de type {isCentre ? 'Centre' : 'Assurance'} accessible
                  </p>
                  <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Créez ou sélectionnez un classeur de type {isCentre ? 'Centre' : 'Assurance'} contenant au moins une année et des mois.
                  </p>
                </div>
              ) : (
                visibleLinkClassifications.map((cls) => (
                  <div
                    key={cls.id}
                    className="rounded-lg border border-zinc-300 dark:border-zinc-700 overflow-hidden"
                  >
                    <div className="px-4 py-2.5 bg-zinc-100 dark:bg-zinc-800/80 border-b border-zinc-300 dark:border-zinc-700 flex items-center justify-between">
                      <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        {cls.siteName ? `${cls.siteName} / ` : ''}
                        {cls.name}
                      </span>
                      <span className="text-xs font-mono-tabular text-zinc-600 dark:text-zinc-400">
                        {cls.years.length} exercice{cls.years.length > 1 ? 's' : ''}
                      </span>
                    </div>

                    {cls.years.length === 0 ? (
                      <p className="p-4 text-xs text-zinc-600 dark:text-zinc-400">
                        Aucune année créée dans ce classeur.
                      </p>
                    ) : (
                      <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                        {cls.years.map((year) => {
                          const selectableMonths = year.months.filter((m) =>
                            linkDialogEntities.some((ent) => !isEntityInMonth(ent.name, m))
                          );
                          const selectableIds = selectableMonths.map((m) => m.id);
                          const allYearSelected =
                            selectableIds.length > 0 &&
                            selectableIds.every((id) => selectedMonthIds.includes(id));

                          return (
                            <div key={year.id} className="p-4 space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 text-xs font-bold font-mono-tabular text-zinc-900 dark:text-zinc-100">
                                  <Calendar className="w-3.5 h-3.5 text-brand" />
                                  Exercice {year.label}
                                </span>
                                {selectableIds.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => toggleAllMonthsInYear(selectableIds)}
                                    className="text-xs font-semibold text-brand hover:underline cursor-pointer"
                                  >
                                    {allYearSelected
                                      ? 'Tout désélectionner'
                                      : `Sélectionner les ${selectableIds.length} mois disponibles`}
                                  </button>
                                )}
                              </div>

                              {year.months.length === 0 ? (
                                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                                  Aucun mois dans cet exercice.
                                </p>
                              ) : (
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                  {year.months.map((month) => {
                                    const allAlreadyPresent = linkDialogEntities.every((ent) =>
                                      isEntityInMonth(ent.name, month)
                                    );
                                    const someAlreadyPresent =
                                      !allAlreadyPresent &&
                                      linkDialogEntities.some((ent) => isEntityInMonth(ent.name, month));
                                    const checked = selectedMonthIds.includes(month.id);

                                    return (
                                      <button
                                        key={month.id}
                                        type="button"
                                        disabled={allAlreadyPresent}
                                        onClick={() => toggleMonthId(month.id)}
                                        className={`px-2.5 py-2 rounded-md border text-left text-xs font-semibold flex items-center gap-2 transition-colors ${
                                          allAlreadyPresent
                                            ? 'border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-500 cursor-not-allowed'
                                            : checked
                                              ? 'border-brand bg-brand-soft text-brand cursor-pointer'
                                              : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 cursor-pointer'
                                        }`}
                                      >
                                        {allAlreadyPresent ? (
                                          <CheckSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                        ) : checked ? (
                                          <CheckSquare className="w-3.5 h-3.5 text-brand shrink-0" />
                                        ) : (
                                          <Square className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                        )}
                                        <span className="truncate flex-1">{month.label}</span>
                                        {allAlreadyPresent && (
                                          <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                                            Lié
                                          </span>
                                        )}
                                        {someAlreadyPresent && (
                                          <span className="text-[10px] font-medium text-amber-700 dark:text-amber-400 shrink-0">
                                            Partiel
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="px-6 py-4 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
              <span className="text-xs font-mono-tabular font-semibold text-zinc-700 dark:text-zinc-300">
                {selectedMonthIds.length} mois sélectionné{selectedMonthIds.length > 1 ? 's' : ''}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLinkDialogEntities(null)}
                  className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={linkingBusy || selectedMonthIds.length === 0}
                  onClick={handleLinkSubmit}
                  className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
                >
                  {linkingBusy ? 'Liaison...' : `Lier (${selectedMonthIds.length} mois)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Link Assurance Group(s) to Existing Months Modal */}
      {linkGroupsDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 shadow-xl flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-4 shrink-0">
              <div>
                <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                  Lier aux mois existants de « {linkGroupsDialog.assurance.name} »
                </h3>
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mt-0.5">
                  Groupes à appliquer :{' '}
                  <strong className="text-zinc-900 dark:text-zinc-100">
                    {linkGroupsDialog.groups.map((g) => g.name).join(', ')}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLinkGroupsDialog(null)}
                aria-label="Fermer"
                className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-2 flex-1">
              {existingAssuranceOccurrences.length === 0 ? (
                <div className="p-6 text-center rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700">
                  <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                    « {linkGroupsDialog.assurance.name} » n’est encore liée à aucun mois accessible.
                  </p>
                </div>
              ) : (
                existingAssuranceOccurrences.map((occ) => {
                  const allPresent = linkGroupsDialog.groups.every((g) =>
                    occ.existingGroupNames.has(g.name.trim().toLowerCase())
                  );
                  const checked = selectedCompanyIds.includes(occ.companyId);
                  return (
                    <button
                      key={occ.companyId}
                      type="button"
                      disabled={allPresent}
                      onClick={() =>
                        setSelectedCompanyIds((prev) =>
                          prev.includes(occ.companyId)
                            ? prev.filter((id) => id !== occ.companyId)
                            : [...prev, occ.companyId]
                        )
                      }
                      className={`w-full px-3.5 py-2.5 rounded-md border text-left flex items-center justify-between gap-3 transition-colors ${
                        allPresent
                          ? 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-500 cursor-not-allowed'
                          : checked
                            ? 'border-brand bg-brand-soft/60 text-zinc-950 dark:text-zinc-50 cursor-pointer'
                            : 'border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 text-zinc-900 dark:text-zinc-100 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {allPresent ? (
                          <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : checked ? (
                          <CheckSquare className="w-4 h-4 text-brand shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-zinc-500 shrink-0" />
                        )}
                        <span className="text-xs font-semibold truncate">
                          {occ.siteName ? `${occ.siteName} / ` : ''}
                          {occ.classificationName} / {occ.yearLabel} / {occ.monthLabel}
                        </span>
                      </div>
                      {allPresent && (
                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                          Déjà présent
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-6 py-4 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
              {(() => {
                const selectableCompanyIds = existingAssuranceOccurrences
                  .filter(
                    (occ) =>
                      !linkGroupsDialog.groups.every((g) =>
                        occ.existingGroupNames.has(g.name.trim().toLowerCase())
                      )
                  )
                  .map((occ) => occ.companyId);
                const allSelectablePicked =
                  selectableCompanyIds.length > 0 &&
                  selectableCompanyIds.every((id) => selectedCompanyIds.includes(id));

                return selectableCompanyIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedCompanyIds(allSelectablePicked ? [] : selectableCompanyIds)
                    }
                    className="text-xs font-semibold text-brand hover:underline cursor-pointer"
                  >
                    {allSelectablePicked
                      ? 'Tout désélectionner'
                      : `Tout sélectionner (${selectableCompanyIds.length})`}
                  </button>
                ) : (
                  <span />
                );
              })()}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLinkGroupsDialog(null)}
                  className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={linkingGroupsBusy || selectedCompanyIds.length === 0}
                  onClick={handleLinkGroupsSubmit}
                  className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
                >
                  {linkingGroupsBusy ? 'Liaison...' : `Appliquer (${selectedCompanyIds.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CSV Import Modal (Assurances & Groupes / Centres & Cliniques) */}
      {csvModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
          aria-label={isCentre ? 'Importer des centres au format CSV' : 'Importer des assurances et groupes au format CSV'}
        >
          <div className="w-full max-w-lg rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-5 shadow-xl max-h-[88vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-md bg-brand-soft text-brand shrink-0">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                    {isCentre ? 'Importer des Centres & Cliniques (CSV)' : 'Importer des Assurances & Groupes (CSV)'}
                  </h3>
                  <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mt-0.5">
                    Les noms importés sont normalisés en majuscules et vérifiés contre toute injection.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                aria-label="Fermer"
                className="p-1.5 rounded text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto flex-1 pr-0.5">
              {/* Step 1: CSV Template download */}
              <div className="p-3.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/60 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      1. Télécharger le modèle CSV
                    </p>
                    <p className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mt-0.5">
                      Séparateur point-virgule (;) ou virgule (,), encodage UTF-8.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={csvDownloadingTemplate}
                    onClick={handleDownloadCsvTemplate}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-brand text-brand bg-white dark:bg-[#161920] hover:bg-brand-soft disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{csvDownloadingTemplate ? 'Téléchargement...' : 'Modèle CSV'}</span>
                  </button>
                </div>
                <div className="text-[11px] font-mono-tabular text-zinc-700 dark:text-zinc-300 bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded px-2.5 py-1.5 overflow-x-auto">
                  {isCentre ? 'centre;notes' : 'assurance;notes_assurance;groupe;notes_groupe'}
                </div>
              </div>

              {/* Step 2: File picker */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  2. Sélectionner votre fichier CSV
                </label>
                <input
                  ref={csvFileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => handleSelectCsvFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <div
                  onClick={() => csvFileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleSelectCsvFile(e.dataTransfer.files?.[0] || null);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      csvFileInputRef.current?.click();
                    }
                  }}
                  className="p-5 rounded-md border-2 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-brand bg-zinc-50/70 dark:bg-zinc-900/40 text-center space-y-1.5 cursor-pointer transition-colors"
                >
                  <Upload className="w-5 h-5 mx-auto text-brand" />
                  {csvFile ? (
                    <>
                      <p className="text-sm font-bold text-zinc-950 dark:text-zinc-50 break-all">{csvFile.name}</p>
                      <p className="text-xs font-mono-tabular text-zinc-600 dark:text-zinc-400">
                        {(csvFile.size / 1024).toFixed(1)} Ko · Cliquez pour changer de fichier
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        Cliquez ou déposez un fichier .csv ici
                      </p>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400">
                        Max 1 Mo · 1 000 lignes · Formules (=, +, -, @) et balises HTML bloquées
                      </p>
                    </>
                  )}
                </div>
              </div>

              {csvError && (
                <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 flex items-start gap-2 text-xs font-medium text-red-800 dark:text-red-300">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{csvError}</span>
                </div>
              )}

              {csvReport && (
                <div className="p-3.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/60 space-y-2.5 text-xs">
                  <div className="flex items-center gap-2 font-bold text-zinc-900 dark:text-zinc-100">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Bilan de l’importation ({csvReport.totalRows} ligne{csvReport.totalRows > 1 ? 's' : ''} analysée{csvReport.totalRows > 1 ? 's' : ''})</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono-tabular">
                    <div className="p-2 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                      <span className="text-zinc-600 dark:text-zinc-400 block text-[11px]">
                        {isCentre ? 'Centres ajoutés' : 'Assurances ajoutées'}
                      </span>
                      <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                        {csvReport.createdEntities}
                      </span>
                    </div>
                    {!isCentre && (
                      <div className="p-2 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                        <span className="text-zinc-600 dark:text-zinc-400 block text-[11px]">Groupes ajoutés</span>
                        <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                          {csvReport.createdGroups}
                        </span>
                      </div>
                    )}
                    <div className="p-2 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                      <span className="text-zinc-600 dark:text-zinc-400 block text-[11px]">Doublons ignorés</span>
                      <span className="text-sm font-bold text-zinc-800 dark:text-zinc-200">
                        {csvReport.skippedDuplicates}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                      <span className="text-zinc-600 dark:text-zinc-400 block text-[11px]">Lignes rejetées</span>
                      <span
                        className={`text-sm font-bold ${
                          csvReport.totalRejected > 0
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-zinc-800 dark:text-zinc-200'
                        }`}
                      >
                        {csvReport.totalRejected}
                      </span>
                    </div>
                  </div>

                  {csvReport.skippedGroupsNoPermission > 0 && (
                    <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                      {csvReport.skippedGroupsNoPermission} groupe(s) ignoré(s) faute de permission « Gérer les groupes d’assurance ».
                    </p>
                  )}

                  {csvReport.rejected.length > 0 && (
                    <div className="space-y-1 pt-1">
                      <p className="text-[11px] font-bold text-red-700 dark:text-red-400">
                        Détail des lignes rejetées {csvReport.totalRejected > csvReport.rejected.length ? `(50 premières sur ${csvReport.totalRejected})` : ''} :
                      </p>
                      <div className="max-h-32 overflow-y-auto rounded border border-red-200 dark:border-red-900/60 bg-white dark:bg-zinc-950 divide-y divide-zinc-200 dark:divide-zinc-800">
                        {csvReport.rejected.map((rej, idx) => (
                          <div key={`${rej.lineNumber}-${idx}`} className="px-2.5 py-1.5 text-[11px] text-red-800 dark:text-red-300">
                            <span className="font-mono-tabular font-bold">Ligne {rej.lineNumber}</span> — {rej.reason}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 shrink-0">
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Fermer
              </button>
              <button
                type="button"
                disabled={!csvFile || csvImporting}
                onClick={handleImportCsvSubmit}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>{csvImporting ? 'Importation...' : 'Importer le CSV'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
