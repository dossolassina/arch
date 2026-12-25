import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  Edit2,
  FolderPlus,
  Layers,
  MapPin,
  Moon,
  Plus,
  RotateCcw,
  Save,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  FRENCH_MONTHS,
  type BrandSettings,
  type ClassificationType,
  type DocumentTypeItem,
  type GedClassification,
  type GedSite,
  type YearNode,
} from '../types/ged.ts';
import { api } from '../lib/api.ts';
import { formatFooterLegalText, getSuggestedNextYear } from '../lib/format.ts';
import { ClassificationTypeCheckboxes } from './ClassificationTypeCheckboxes.tsx';

interface AdminBrandViewProps {
  brand: BrandSettings;
  documentTypes: DocumentTypeItem[];
  sites: GedSite[];
  classifications: GedClassification[];
  tree: YearNode[];
  onBrandUpdated: (brand: BrandSettings) => void;
  onDocumentTypesUpdated: (types: DocumentTypeItem[]) => void;
  onStructureUpdated: () => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

const COLOR_PRESETS = [
  { name: 'Bleu Institutionnel', primary: '#16428B', secondary: '#111827' },
  { name: 'Vert Forêt', primary: '#0F6B4E', secondary: '#0C2D24' },
  { name: 'Anthracite', primary: '#27272A', secondary: '#09090B' },
  { name: 'Bordeaux', primary: '#881337', secondary: '#1C1917' },
  { name: 'Bleu Pétrole', primary: '#0F5C73', secondary: '#0E2431' },
];

export function AdminBrandView({
  brand,
  documentTypes,
  sites,
  classifications,
  onBrandUpdated,
  onDocumentTypesUpdated,
  onStructureUpdated,
  onToast,
}: AdminBrandViewProps) {
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);

  const [appName, setAppName] = useState(brand.appName);
  const [primaryColor, setPrimaryColor] = useState(brand.primaryColor);
  const [secondaryColor, setSecondaryColor] = useState(brand.secondaryColor);
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>(brand.themeMode);
  const [welcomeMessage, setWelcomeMessage] = useState(brand.welcomeMessage);
  const [footerLegalText, setFooterLegalText] = useState(() => formatFooterLegalText(brand.footerLegalText));
  const [savingBrand, setSavingBrand] = useState(false);

  // Document types state
  const [newTypeLabel, setNewTypeLabel] = useState('');
  const [newTypeColor, setNewTypeColor] = useState('#16428B');
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [editingTypeLabel, setEditingTypeLabel] = useState('');
  const [editingTypeColor, setEditingTypeColor] = useState('#16428B');

  // Sites CRUD state
  const [newSiteName, setNewSiteName] = useState('');
  const [creatingSite, setCreatingSite] = useState(false);
  const [editingSiteId, setEditingSiteId] = useState<string | null>(null);
  const [editingSiteName, setEditingSiteName] = useState('');
  const [confirmDeleteSite, setConfirmDeleteSite] = useState<GedSite | null>(null);

  // Classeurs CRUD state
  const [newClassificationName, setNewClassificationName] = useState('');
  const [newClassificationType, setNewClassificationType] = useState<ClassificationType>('assurance');
  const [newClassificationSiteId, setNewClassificationSiteId] = useState<string>(() => sites[0]?.id || '');
  const [creatingClassification, setCreatingClassification] = useState(false);
  const [updatingClsTypeId, setUpdatingClsTypeId] = useState<string | null>(null);
  const [updatingClsSiteId, setUpdatingClsSiteId] = useState<string | null>(null);
  const [editingClassificationId, setEditingClassificationId] = useState<string | null>(null);
  const [editingClassificationName, setEditingClassificationName] = useState('');
  const [confirmDeleteClassification, setConfirmDeleteClassification] = useState<GedClassification | null>(null);

  // Full data reset modal state (10-char alphanumeric code + 30s cancellable countdown)
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetStage, setResetStage] = useState<'loading' | 'verify' | 'countdown' | 'executing'>('loading');
  const [resetChallengeCode, setResetChallengeCode] = useState('');
  const [resetCodeInput, setResetCodeInput] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetCountdown, setResetCountdown] = useState(30);
  const resetExecutingRef = useRef(false);

  // Assurances, Groups & Centres management directly inside Personnalisation
  const [selectedClassificationId, setSelectedClassificationId] = useState<string>('');
  const [selectedYearId, setSelectedYearId] = useState<string>('');
  const [selectedMonthId, setSelectedMonthId] = useState<string>('');
  const [newPrimaryName, setNewPrimaryName] = useState('');
  const [creatingPrimary, setCreatingPrimary] = useState(false);
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [editingCompanyName, setEditingCompanyName] = useState('');
  const [newGroupByCompany, setNewGroupByCompany] = useState<Record<string, string>>({});
  const [creatingGroupForCompanyId, setCreatingGroupForCompanyId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');
  const [addingPeriod, setAddingPeriod] = useState(false);
  const [newYearLabel, setNewYearLabel] = useState(String(new Date().getFullYear()));
  const [newMonthNum, setNewMonthNum] = useState(new Date().getMonth() + 1);

  // Keep newClassificationSiteId synchronized with available sites
  useEffect(() => {
    if (sites.length === 0) {
      if (newClassificationSiteId !== '') setNewClassificationSiteId('');
      return;
    }
    if (!sites.some((s) => s.id === newClassificationSiteId)) {
      setNewClassificationSiteId(sites[0].id);
    }
  }, [sites, newClassificationSiteId]);

  // Keep selectedClassificationId, selectedYearId & selectedMonthId synchronized
  useEffect(() => {
    if (classifications.length === 0) {
      setSelectedClassificationId('');
      setSelectedYearId('');
      setSelectedMonthId('');
      return;
    }
    const currentCls = classifications.find((c) => c.id === selectedClassificationId) || classifications[0];
    if (currentCls.id !== selectedClassificationId) {
      setSelectedClassificationId(currentCls.id);
    }
    const currentYear = currentCls.years.find((y) => y.id === selectedYearId) || currentCls.years[0];
    const nextYearId = currentYear ? currentYear.id : '';
    if (nextYearId !== selectedYearId) {
      setSelectedYearId(nextYearId);
    }
    const currentMonth = currentYear?.months.find((m) => m.id === selectedMonthId) || currentYear?.months[0];
    const nextMonthId = currentMonth ? currentMonth.id : '';
    if (nextMonthId !== selectedMonthId) {
      setSelectedMonthId(nextMonthId);
    }
  }, [classifications, selectedClassificationId, selectedYearId, selectedMonthId]);

  const activeClassification = useMemo(
    () => classifications.find((c) => c.id === selectedClassificationId) || null,
    [classifications, selectedClassificationId]
  );
  const activeYear = useMemo(
    () => activeClassification?.years.find((y) => y.id === selectedYearId) || null,
    [activeClassification, selectedYearId]
  );
  const activeMonth = useMemo(
    () => activeYear?.months.find((m) => m.id === selectedMonthId) || null,
    [activeYear, selectedMonthId]
  );

  const suggestedNextYear = useMemo(
    () => getSuggestedNextYear(activeClassification?.years || []),
    [activeClassification]
  );

  useEffect(() => {
    if (addingPeriod) {
      setNewYearLabel(suggestedNextYear);
    }
  }, [addingPeriod, suggestedNextYear]);

  const handleSaveBrand = async (e: FormEvent) => {
    e.preventDefault();
    setSavingBrand(true);
    try {
      const normalizedFooter = formatFooterLegalText(footerLegalText);
      const res = await api.updateBrand({
        appName,
        primaryColor,
        secondaryColor,
        themeMode,
        welcomeMessage,
        footerLegalText: normalizedFooter,
      });
      setFooterLegalText(formatFooterLegalText(res.brand.footerLegalText));
      onBrandUpdated(res.brand);
      onToast('success', 'Paramètres de marque blanche appliqués en temps réel.');
    } catch (err: any) {
      onToast('error', err?.message || 'Erreur lors de la sauvegarde.');
    } finally {
      setSavingBrand(false);
    }
  };

  const handleUploadAsset = async (kind: 'logo' | 'favicon', file: File) => {
    try {
      const res = await api.uploadBrandAsset(kind, file);
      onBrandUpdated(res.brand);
      onToast('success', kind === 'logo' ? 'Logo personnalisé mis à jour.' : 'Favicon personnalisé mis à jour.');
    } catch (err: any) {
      onToast('error', err?.message || 'Téléversement impossible.');
    }
  };

  const handleDeleteAsset = async (kind: 'logo' | 'favicon') => {
    try {
      const res = await api.deleteBrandAsset(kind);
      onBrandUpdated(res.brand);
      onToast('info', kind === 'logo' ? 'Logo réinitialisé par défaut.' : 'Favicon réinitialisé.');
    } catch (err: any) {
      onToast('error', err?.message || 'Réinitialisation impossible.');
    }
  };

  const handleAddType = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTypeLabel.trim()) return;
    try {
      const res = await api.createDocumentType(newTypeLabel.trim(), newTypeColor);
      onDocumentTypesUpdated(res.documentTypes);
      setNewTypeLabel('');
      onToast('success', `Type « ${newTypeLabel.trim()} » ajouté.`);
    } catch (err: any) {
      onToast('error', err?.message || 'Ajout impossible.');
    }
  };

  const handleSaveTypeEdit = async (id: string) => {
    if (!editingTypeLabel.trim()) return;
    try {
      const res = await api.updateDocumentType(id, editingTypeLabel.trim(), editingTypeColor);
      onDocumentTypesUpdated(res.documentTypes);
      setEditingTypeId(null);
      onToast('success', 'Catégorie renommée.');
    } catch (err: any) {
      onToast('error', err?.message || 'Modification impossible.');
    }
  };

  const handleDeleteType = async (id: string) => {
    try {
      const res = await api.deleteDocumentType(id);
      onDocumentTypesUpdated(res.documentTypes);
      onToast('info', 'Catégorie déplacée dans la corbeille.');
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  // Sites CRUD handlers
  const handleAddSite = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newSiteName.trim();
    if (trimmed.length < 2) {
      onToast('error', 'Le nom du site doit contenir au moins 2 caractères.');
      return;
    }
    setCreatingSite(true);
    try {
      const res = await api.createSite(trimmed);
      setNewSiteName('');
      onToast('success', `Site « ${res.site.name} » créé.`);
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de créer ce site.');
    } finally {
      setCreatingSite(false);
    }
  };

  const handleRenameSite = async (id: string) => {
    const trimmed = editingSiteName.trim();
    if (trimmed.length < 2) return;
    try {
      await api.renameSite(id, trimmed);
      setEditingSiteId(null);
      onToast('success', 'Site renommé.');
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Renommage impossible.');
    }
  };

  const handleDeleteSite = async () => {
    if (!confirmDeleteSite) return;
    try {
      await api.deleteSite(confirmDeleteSite.id);
      onToast('info', `Site « ${confirmDeleteSite.name} » déplacé dans la corbeille.`);
      setConfirmDeleteSite(null);
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  // Classeurs CRUD handlers
  const handleAddClassification = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newClassificationName.trim();
    if (trimmed.length < 2) {
      onToast('error', 'Le nom du classeur doit contenir au moins 2 caractères.');
      return;
    }
    const targetSiteId = newClassificationSiteId || sites[0]?.id || undefined;
    if (sites.length > 0 && !targetSiteId) {
      onToast('error', 'Veuillez sélectionner un site.');
      return;
    }
    setCreatingClassification(true);
    try {
      const res = await api.createClassification(trimmed, newClassificationType, targetSiteId);
      const targetSiteName = sites.find((s) => s.id === targetSiteId)?.name;
      setNewClassificationName('');
      setNewClassificationType('assurance');
      setSelectedClassificationId(res.classification.id);
      onToast(
        'success',
        targetSiteName
          ? `Classeur « ${res.classification.name} » créé dans « ${targetSiteName} ».`
          : `Classeur « ${res.classification.name} » créé.`
      );
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de créer ce classeur.');
    } finally {
      setCreatingClassification(false);
    }
  };

  const handleChangeClassificationType = async (cls: GedClassification, nextType: ClassificationType) => {
    if (cls.type === nextType || updatingClsTypeId === cls.id) return;
    setUpdatingClsTypeId(cls.id);
    try {
      await api.updateClassification(cls.id, { type: nextType });
      onToast(
        'success',
        `Classeur « ${cls.name} » défini sur ${nextType === 'centre' ? 'Centre' : 'Assurance'}.`
      );
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Modification impossible.');
    } finally {
      setUpdatingClsTypeId(null);
    }
  };

  const handleChangeClassificationSite = async (cls: GedClassification, nextSiteId: string) => {
    if (!nextSiteId || cls.siteId === nextSiteId || updatingClsSiteId === cls.id) return;
    setUpdatingClsSiteId(cls.id);
    try {
      await api.updateClassification(cls.id, { siteId: nextSiteId });
      const targetSite = sites.find((s) => s.id === nextSiteId);
      onToast('success', `Classeur « ${cls.name} » déplacé dans « ${targetSite?.name || 'le site'} ».`);
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Modification impossible.');
    } finally {
      setUpdatingClsSiteId(null);
    }
  };

  const handleRenameClassification = async (id: string) => {
    const trimmed = editingClassificationName.trim();
    if (trimmed.length < 2) return;
    try {
      await api.renameClassification(id, trimmed);
      setEditingClassificationId(null);
      onToast('success', 'Classeur renommé.');
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Renommage impossible.');
    }
  };

  const handleDeleteClassification = async () => {
    if (!confirmDeleteClassification) return;
    try {
      await api.deleteClassification(confirmDeleteClassification.id);
      onToast('info', `Classeur « ${confirmDeleteClassification.name} » déplacé dans la corbeille.`);
      setConfirmDeleteClassification(null);
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  // Full data reset workflow handlers
  const openResetModal = async () => {
    setResetModalOpen(true);
    setResetStage('loading');
    setResetChallengeCode('');
    setResetCodeInput('');
    setResetError(null);
    setResetCountdown(30);
    resetExecutingRef.current = false;
    try {
      const res = await api.requestResetChallenge();
      setResetChallengeCode(res.code);
      setResetStage('verify');
    } catch (err: any) {
      setResetModalOpen(false);
      onToast('error', err?.message || 'Impossible de démarrer la réinitialisation.');
    }
  };

  const handleCancelReset = (fromCountdown = false) => {
    if (resetStage === 'executing') return;
    setResetModalOpen(false);
    setResetStage('loading');
    setResetChallengeCode('');
    setResetCodeInput('');
    setResetError(null);
    setResetCountdown(30);
    resetExecutingRef.current = false;
    api.cancelResetChallenge().catch(() => {});
    if (fromCountdown) {
      onToast('info', 'Réinitialisation annulée. Aucune donnée n’a été supprimée.');
    }
  };

  const handleValidateResetCode = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = resetCodeInput.trim().toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(cleaned)) {
      setResetError('Le code doit contenir exactement 10 caractères alphanumériques.');
      return;
    }
    if (cleaned !== resetChallengeCode) {
      setResetError('Le code saisi ne correspond pas au code de confirmation affiché.');
      return;
    }
    setResetError(null);
    setResetCountdown(30);
    setResetStage('countdown');
  };

  // 30-second countdown timer that executes reset at 0s unless cancelled
  useEffect(() => {
    if (!resetModalOpen || resetStage !== 'countdown') return;
    if (resetCountdown <= 0) {
      if (resetExecutingRef.current) return;
      resetExecutingRef.current = true;
      setResetStage('executing');
      api
        .executeSystemReset(resetChallengeCode)
        .then((res) => {
          setAppName(res.brand.appName);
          setPrimaryColor(res.brand.primaryColor);
          setSecondaryColor(res.brand.secondaryColor);
          setThemeMode(res.brand.themeMode);
          setWelcomeMessage(res.brand.welcomeMessage);
          setFooterLegalText(formatFooterLegalText(res.brand.footerLegalText));
          onBrandUpdated(res.brand);
          onDocumentTypesUpdated(res.documentTypes);
          onStructureUpdated();
          setResetModalOpen(false);
          setResetStage('loading');
          setResetChallengeCode('');
          setResetCodeInput('');
          onToast('success', 'Toutes les données enregistrées ont été supprimées et l’application a été réinitialisée.');
        })
        .catch((err: any) => {
          resetExecutingRef.current = false;
          setResetError(err?.message || 'Erreur lors de la réinitialisation.');
          setResetStage('verify');
        });
      return;
    }

    const timer = window.setTimeout(() => {
      setResetCountdown((prev) => prev - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    resetModalOpen,
    resetStage,
    resetCountdown,
    resetChallengeCode,
    onBrandUpdated,
    onDocumentTypesUpdated,
    onStructureUpdated,
    onToast,
  ]);

  // Companies CRUD inside Personnalisation
  const handleCreatePeriod = async (e: FormEvent) => {
    e.preventDefault();
    const clsId = activeClassification?.id;
    if (!clsId) {
      onToast('error', 'Veuillez d’abord créer ou sélectionner un classeur.');
      return;
    }
    try {
      const trimmedYear = newYearLabel.trim();
      const targetYear = activeClassification.years.find((y) => y.label === trimmedYear);
      let yearId = targetYear?.id;
      let monthId = '';

      if (!targetYear) {
        const yRes = await api.createYear(trimmedYear, clsId);
        yearId = yRes.id;
        const autoMonth = yRes.months?.find((m) => m.monthNumber === newMonthNum);
        monthId = autoMonth?.id || '';
      } else {
        yearId = targetYear.id;
        const existingMonth = targetYear.months.find((m) => m.monthNumber === newMonthNum);
        if (existingMonth) {
          monthId = existingMonth.id;
        }
      }

      const monthInfo = FRENCH_MONTHS.find((m) => m.number === newMonthNum);
      if (!monthId) {
        const mRes = await api.createMonth(yearId, newMonthNum, monthInfo?.label || `Mois ${newMonthNum}`);
        monthId = mRes.id;
      }

      setSelectedYearId(yearId);
      setSelectedMonthId(monthId);
      setAddingPeriod(false);
      onToast(
        'success',
        !targetYear
          ? `Année ${trimmedYear} créée avec ses 12 mois (${monthInfo?.label} sélectionné).`
          : `Période ${monthInfo?.label} ${trimmedYear} prête.`
      );
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible de créer cette période.');
    }
  };

  const activeClsIsCentre = activeClassification?.type === 'centre';
  const activeMonthCentres = useMemo(
    () => (activeMonth ? activeMonth.companies.flatMap((c) => c.subCompanies) : []),
    [activeMonth]
  );

  const handleAddPrimary = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedMonthId) {
      onToast('error', 'Veuillez d’abord sélectionner ou créer une année et un mois.');
      return;
    }
    const trimmed = newPrimaryName.trim();
    if (trimmed.length < 2) {
      onToast(
        'error',
        activeClsIsCentre
          ? 'Le nom du centre doit contenir au moins 2 caractères.'
          : 'Le nom de l’assurance doit contenir au moins 2 caractères.'
      );
      return;
    }
    setCreatingPrimary(true);
    try {
      if (activeClsIsCentre) {
        await api.createSubCompanyForMonth(selectedMonthId, trimmed);
        onToast('success', `Centre « ${trimmed} » ajouté.`);
      } else {
        await api.createCompany(selectedMonthId, trimmed);
        onToast('success', `Assurance « ${trimmed} » ajoutée.`);
      }
      setNewPrimaryName('');
      onStructureUpdated();
    } catch (err: any) {
      onToast(
        'error',
        err?.message || (activeClsIsCentre ? 'Impossible d’ajouter ce centre.' : 'Impossible d’ajouter cette assurance.')
      );
    } finally {
      setCreatingPrimary(false);
    }
  };

  const handleRenameCompany = async (companyId: string) => {
    const trimmed = editingCompanyName.trim();
    if (trimmed.length < 2) return;
    try {
      await api.renameCompany(companyId, trimmed);
      setEditingCompanyId(null);
      onToast('success', 'Assurance renommée.');
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Renommage impossible.');
    }
  };

  const handleDeleteCompany = async (companyId: string, name: string) => {
    try {
      await api.deleteCompany(companyId);
      onToast('info', `Assurance « ${name} » déplacée dans la corbeille.`);
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  const handleAddGroupToCompany = async (e: FormEvent, companyId: string) => {
    e.preventDefault();
    const trimmed = (newGroupByCompany[companyId] || '').trim();
    if (trimmed.length < 2) {
      onToast('error', 'Le nom du groupe doit contenir au moins 2 caractères.');
      return;
    }
    setCreatingGroupForCompanyId(companyId);
    try {
      await api.createSubCompany(companyId, trimmed);
      setNewGroupByCompany((prev) => ({ ...prev, [companyId]: '' }));
      onToast('success', `Groupe « ${trimmed} » ajouté.`);
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Impossible d’ajouter ce groupe.');
    } finally {
      setCreatingGroupForCompanyId(null);
    }
  };

  const handleRenameGroup = async (groupId: string) => {
    const trimmed = editingGroupName.trim();
    if (trimmed.length < 2) return;
    try {
      await api.renameSubCompany(groupId, trimmed);
      setEditingGroupId(null);
      onToast('success', activeClsIsCentre ? 'Centre renommé.' : 'Groupe renommé.');
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Renommage impossible.');
    }
  };

  const handleDeleteGroup = async (groupId: string, name: string) => {
    try {
      await api.deleteSubCompany(groupId);
      onToast('info', `${activeClsIsCentre ? 'Centre' : 'Groupe'} « ${name} » déplacé dans la corbeille.`);
      onStructureUpdated();
    } catch (err: any) {
      onToast('error', err?.message || 'Suppression impossible.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
          Personnalisation
        </h1>
        <button
          type="button"
          onClick={openResetModal}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-semibold border border-red-300 dark:border-red-900/70 bg-white dark:bg-[#161920] text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Réinitialiser les données</span>
        </button>
      </div>

      {/* SECTION 0A: Gestion des Sites */}
      <section className="p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-5">
        <div className="flex items-center gap-3 pb-4 border-b border-zinc-200 dark:border-zinc-800">
          <MapPin className="w-5 h-5 text-brand shrink-0" />
          <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">Gestion des Sites</h2>
        </div>

        <form onSubmit={handleAddSite} className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
          <div className="flex-1 space-y-1">
            <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">Nouveau site *</label>
            <input
              type="text"
              required
              value={newSiteName}
              onChange={(e) => setNewSiteName(e.target.value)}
              placeholder="ex. Siège, Agence Nord, Centre Abidjan..."
              className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
            />
          </div>
          <button
            type="submit"
            disabled={creatingSite}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Ajouter le site</span>
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {sites.map((site) => {
            const isEditing = editingSiteId === site.id;
            return (
              <div
                key={site.id}
                className="p-3.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/60 flex items-center justify-between gap-2"
              >
                {isEditing ? (
                  <div className="flex-1 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={editingSiteName}
                      onChange={(e) => setEditingSiteName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleRenameSite(site.id);
                        }
                      }}
                      className="flex-1 min-w-0 px-2.5 py-1 rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                    />
                    <button
                      type="button"
                      onClick={() => handleRenameSite(site.id)}
                      className="px-2.5 py-1 rounded bg-brand text-white text-xs font-semibold cursor-pointer"
                    >
                      OK
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSiteId(null)}
                      className="px-2 py-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <p className="font-display text-sm font-bold text-zinc-950 dark:text-zinc-50 truncate">
                        {site.name}
                      </p>
                      <p className="text-xs font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400 mt-0.5">
                        {site.classifications.length} classeur{site.classifications.length > 1 ? 's' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSiteId(site.id);
                          setEditingSiteName(site.name);
                        }}
                        title="Renommer le site"
                        className="p-1.5 rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      {sites.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSite(site)}
                          title="Supprimer le site"
                          className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 0B: Gestion de Classeurs */}
      <section className="p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-5">
        <div className="flex items-center gap-3 pb-4 border-b border-zinc-200 dark:border-zinc-800">
          <Layers className="w-5 h-5 text-brand shrink-0" />
          <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
            Gestion de Classeurs
          </h2>
        </div>

        <form onSubmit={handleAddClassification} className="space-y-3">
          <div className="flex flex-col lg:flex-row items-stretch lg:items-end gap-3">
            <div className="flex-1 space-y-1">
              <label
                htmlFor="new-classification-name"
                className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
              >
                Nouveau classeur *
              </label>
              <input
                id="new-classification-name"
                type="text"
                required
                value={newClassificationName}
                onChange={(e) => setNewClassificationName(e.target.value)}
                placeholder="ex. Archives RH, Direction Juridique, Comptabilité..."
                className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
              />
            </div>
            {sites.length > 0 && (
              <div className="lg:w-56 space-y-1">
                <label
                  htmlFor="new-classification-site"
                  className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                >
                  Site *
                </label>
                <select
                  id="new-classification-site"
                  required
                  value={newClassificationSiteId}
                  onChange={(e) => setNewClassificationSiteId(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <ClassificationTypeCheckboxes
                value={newClassificationType}
                onChange={setNewClassificationType}
                label="Type de classeur"
              />
            </div>
            <button
              type="submit"
              disabled={creatingClassification}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Ajouter le classeur</span>
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {classifications.map((cls) => {
            const isCentre = cls.type === 'centre';
            const assuranceTotal = isCentre
              ? 0
              : cls.years.reduce(
                  (sum, y) => sum + y.months.reduce((msum, m) => msum + m.companies.length, 0),
                  0
                );
            const leafTotal = cls.years.reduce(
              (sum, y) =>
                sum +
                y.months.reduce(
                  (msum, m) => msum + m.companies.reduce((csum, c) => csum + c.subCompanies.length, 0),
                  0
                ),
              0
            );
            const isEditing = editingClassificationId === cls.id;
            return (
              <div
                key={cls.id}
                className="p-3.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/60 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  {isEditing ? (
                    <div className="flex-1 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={editingClassificationName}
                        onChange={(e) => setEditingClassificationName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleRenameClassification(cls.id);
                          }
                        }}
                        className="flex-1 min-w-0 px-2.5 py-1 rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                      />
                      <button
                        type="button"
                        onClick={() => handleRenameClassification(cls.id)}
                        className="px-2.5 py-1 rounded bg-brand text-white text-xs font-semibold cursor-pointer"
                      >
                        OK
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingClassificationId(null)}
                        className="px-2 py-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                      >
                        Annuler
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <p className="font-display text-sm font-bold text-zinc-950 dark:text-zinc-50 truncate">
                          {cls.name}
                        </p>
                        <p className="text-xs font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400 mt-0.5">
                          {cls.years.length} année{cls.years.length > 1 ? 's' : ''} ·{' '}
                          {isCentre
                            ? `${leafTotal} centre${leafTotal > 1 ? 's' : ''}`
                            : `${assuranceTotal} assurance${assuranceTotal > 1 ? 's' : ''} · ${leafTotal} groupe${leafTotal > 1 ? 's' : ''}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingClassificationId(cls.id);
                            setEditingClassificationName(cls.name);
                          }}
                          title="Renommer le classeur"
                          className="p-1.5 rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        {classifications.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteClassification(cls)}
                            title="Supprimer le classeur"
                            className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>

                <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
                  {sites.length > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 shrink-0">
                        Site :
                      </span>
                      <select
                        aria-label={`Site du classeur ${cls.name}`}
                        value={cls.siteId}
                        disabled={updatingClsSiteId === cls.id}
                        onChange={(e) => handleChangeClassificationSite(cls, e.target.value)}
                        className="flex-1 min-w-0 px-2 py-1 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-medium text-zinc-900 dark:text-zinc-100 disabled:opacity-50"
                      >
                        {sites.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <ClassificationTypeCheckboxes
                    compact
                    value={cls.type || 'assurance'}
                    disabled={updatingClsTypeId === cls.id}
                    onChange={(nextType) => handleChangeClassificationType(cls, nextType)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 1: Gestion des assurances, groupes & centres */}
      <section className="p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-3">
            <Layers className="w-5 h-5 text-brand shrink-0" />
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Gestion des assurances, groupes & centres
            </h2>
          </div>

          <button
            type="button"
            onClick={() =>
              setAddingPeriod((v) => {
                if (!v) {
                  setNewYearLabel(suggestedNextYear);
                }
                return !v;
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-300 dark:border-zinc-600 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>{addingPeriod ? 'Fermer' : 'Nouvelle période (Année / Mois)'}</span>
          </button>
        </div>

        {/* Optional inline Year/Month creation */}
        {addingPeriod && (
          <form
            onSubmit={handleCreatePeriod}
            className="p-4 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 flex flex-wrap items-end gap-3"
          >
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">Année</label>
              <input
                type="text"
                required
                pattern="\d{4}"
                value={newYearLabel}
                onChange={(e) => setNewYearLabel(e.target.value)}
                placeholder={suggestedNextYear}
                className="w-28 px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-mono-tabular text-zinc-950 dark:text-zinc-50"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">Mois</label>
              <select
                value={newMonthNum}
                onChange={(e) => setNewMonthNum(Number(e.target.value))}
                className="px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
              >
                {FRENCH_MONTHS.map((m) => (
                  <option key={m.number} value={m.number}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer"
            >
              Créer la période
            </button>
          </form>
        )}

        {/* Period picker + Add Assurance (for Assurance) or Centre (for Centre) */}
        <form onSubmit={handleAddPrimary} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-3 space-y-1">
            <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">Classeur</label>
            <select
              value={selectedClassificationId}
              onChange={(e) => {
                const nextCls = classifications.find((c) => c.id === e.target.value);
                setSelectedClassificationId(e.target.value);
                const firstY = nextCls?.years[0];
                setSelectedYearId(firstY?.id || '');
                setSelectedMonthId(firstY?.months[0]?.id || '');
              }}
              className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
            >
              {classifications.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.siteName && sites.length > 1 ? ` (${c.siteName})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 space-y-1">
            <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">Année</label>
            <select
              value={selectedYearId}
              onChange={(e) => {
                const nextYear = activeClassification?.years.find((y) => y.id === e.target.value);
                setSelectedYearId(e.target.value);
                setSelectedMonthId(nextYear?.months[0]?.id || '');
              }}
              className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-mono-tabular font-medium text-zinc-950 dark:text-zinc-50"
            >
              {(activeClassification?.years || []).length === 0 ? (
                <option value="">Aucune année</option>
              ) : (
                (activeClassification?.years || []).map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="md:col-span-2 space-y-1">
            <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">Mois</label>
            <select
              value={selectedMonthId}
              onChange={(e) => setSelectedMonthId(e.target.value)}
              className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
            >
              {(activeYear?.months || []).length === 0 ? (
                <option value="">Aucun mois</option>
              ) : (
                (activeYear?.months || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="md:col-span-3 space-y-1">
            <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
              {activeClsIsCentre ? 'Nom du centre *' : 'Nom de l’assurance *'}
            </label>
            <input
              type="text"
              required
              value={newPrimaryName}
              onChange={(e) => setNewPrimaryName(e.target.value)}
              placeholder={activeClsIsCentre ? 'ex. Centre Plateau, Centre Nord' : 'ex. AXA, Sanlam, Allianz'}
              className="w-full px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={creatingPrimary || !selectedMonthId}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Ajouter</span>
            </button>
          </div>
        </form>

        {/* Existing Centres list (Centre classeur) */}
        {activeMonth && activeClsIsCentre && (
          <div className="space-y-2.5 pt-2">
            <p className="text-xs font-bold text-zinc-700 dark:text-zinc-300">
              Centres enregistrés en {activeMonth.label} {activeYear?.label} ({activeMonthCentres.length})
            </p>
            {activeMonthCentres.length === 0 ? (
              <p className="text-sm text-zinc-600 dark:text-zinc-400 p-4 rounded-md border border-dashed border-zinc-300 dark:border-zinc-700 text-center">
                Aucun centre dans cette période. Utilisez le formulaire ci-dessus pour en ajouter un.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeMonthCentres.map((sc) => (
                  <div
                    key={sc.id}
                    className="p-3.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/60 flex items-center justify-between gap-2"
                  >
                    {editingGroupId === sc.id ? (
                      <div className="flex-1 flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingGroupName}
                          onChange={(e) => setEditingGroupName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleRenameGroup(sc.id);
                            }
                          }}
                          className="flex-1 min-w-0 px-2.5 py-1 rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                        />
                        <button
                          type="button"
                          onClick={() => handleRenameGroup(sc.id)}
                          className="px-2.5 py-1 rounded bg-brand text-white text-xs font-semibold cursor-pointer"
                        >
                          OK
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingGroupId(null)}
                          className="px-2 py-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                        >
                          Annuler
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0">
                          <p className="font-display text-sm font-bold text-zinc-950 dark:text-zinc-50 truncate">
                            {sc.name}
                          </p>
                          <p className="text-xs font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400 mt-0.5">
                            {sc.documentCount} document{sc.documentCount > 1 ? 's' : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGroupId(sc.id);
                              setEditingGroupName(sc.name);
                            }}
                            title="Renommer le centre"
                            className="p-1.5 rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteGroup(sc.id, sc.name)}
                            title="Supprimer le centre"
                            className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Existing Assurances & nested Groupes list (Assurance classeur) */}
        {activeMonth && !activeClsIsCentre && (
          <div className="space-y-3 pt-2">
            <p className="text-xs font-bold text-zinc-700 dark:text-zinc-300">
              Assurances enregistrées en {activeMonth.label} {activeYear?.label} ({activeMonth.companies.length})
            </p>
            {activeMonth.companies.length === 0 ? (
              <p className="text-sm text-zinc-600 dark:text-zinc-400 p-4 rounded-md border border-dashed border-zinc-300 dark:border-zinc-700 text-center">
                Aucune assurance dans cette période. Utilisez le formulaire ci-dessus pour en ajouter une.
              </p>
            ) : (
              <div className="space-y-3">
                {activeMonth.companies.map((company) => (
                  <div
                    key={company.id}
                    className="p-4 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/60 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-200 dark:border-zinc-800">
                      {editingCompanyId === company.id ? (
                        <div className="flex-1 flex items-center gap-1.5">
                          <input
                            type="text"
                            value={editingCompanyName}
                            onChange={(e) => setEditingCompanyName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleRenameCompany(company.id);
                              }
                            }}
                            className="flex-1 min-w-0 px-2.5 py-1 rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                          />
                          <button
                            type="button"
                            onClick={() => handleRenameCompany(company.id)}
                            className="px-2.5 py-1 rounded bg-brand text-white text-xs font-semibold cursor-pointer"
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCompanyId(null)}
                            className="px-2 py-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2 min-w-0">
                            <Building2 className="w-4 h-4 text-brand shrink-0" />
                            <p className="font-display text-sm font-bold text-zinc-950 dark:text-zinc-50 truncate">
                              {company.name}
                            </p>
                            <span className="text-xs font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400">
                              ({company.subCompanies.length} groupe{company.subCompanies.length > 1 ? 's' : ''})
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCompanyId(company.id);
                                setEditingCompanyName(company.name);
                              }}
                              title="Renommer l’assurance"
                              className="p-1.5 rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCompany(company.id, company.name)}
                              title="Supprimer l’assurance"
                              className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Inline add Groupe form for this Assurance */}
                    <form
                      onSubmit={(e) => handleAddGroupToCompany(e, company.id)}
                      className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
                    >
                      <input
                        type="text"
                        required
                        value={newGroupByCompany[company.id] || ''}
                        onChange={(e) =>
                          setNewGroupByCompany((prev) => ({ ...prev, [company.id]: e.target.value }))
                        }
                        placeholder={`Ajouter un groupe dans ${company.name}...`}
                        className="flex-1 px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-medium text-zinc-950 dark:text-zinc-50"
                      />
                      <button
                        type="submit"
                        disabled={creatingGroupForCompanyId === company.id}
                        className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Ajouter groupe</span>
                      </button>
                    </form>

                    {company.subCompanies.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                        {company.subCompanies.map((sc) => (
                          <div
                            key={sc.id}
                            className="p-2.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 flex items-center justify-between gap-2"
                          >
                            {editingGroupId === sc.id ? (
                              <div className="flex-1 flex items-center gap-1">
                                <input
                                  type="text"
                                  value={editingGroupName}
                                  onChange={(e) => setEditingGroupName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleRenameGroup(sc.id);
                                    }
                                  }}
                                  className="flex-1 min-w-0 px-2 py-1 rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-xs text-zinc-950 dark:text-zinc-50"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleRenameGroup(sc.id)}
                                  className="px-2 py-1 rounded bg-brand text-white text-xs font-semibold cursor-pointer"
                                >
                                  OK
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingGroupId(null)}
                                  className="px-1.5 py-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                                >
                                  ×
                                </button>
                              </div>
                            ) : (
                              <>
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-zinc-950 dark:text-zinc-50 truncate">
                                    {sc.name}
                                  </p>
                                  <p className="text-[11px] font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400">
                                    {sc.documentCount} document{sc.documentCount > 1 ? 's' : ''}
                                  </p>
                                </div>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingGroupId(sc.id);
                                      setEditingGroupName(sc.name);
                                    }}
                                    title="Renommer le groupe"
                                    className="p-1 rounded text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                                  >
                                    <Edit2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteGroup(sc.id, sc.name)}
                                    title="Supprimer le groupe"
                                    className="p-1 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* SECTION 2 & 3: Identity / Theme + Customizable Document Types */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSaveBrand}
          className="xl:col-span-7 p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-6"
        >
          <div className="space-y-4">
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Identité & Apparence
            </h2>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                Nom de l’application (titre, barre latérale, page de connexion)
              </label>
              <input
                type="text"
                required
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm font-medium text-zinc-950 dark:text-zinc-50"
              />
            </div>

            {/* Logo & Favicon Uploads */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div className="p-4 rounded-md border border-zinc-300 dark:border-zinc-700 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Logo personnalisé</span>
                  {brand.logoUrl && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAsset('logo')}
                      className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer"
                    >
                      Réinitialiser
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 flex items-center justify-center overflow-hidden shrink-0">
                    {brand.logoUrl ? (
                      <img src={brand.logoUrl} alt="Logo" className="h-full w-full object-contain p-1" />
                    ) : (
                      <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">Défaut</span>
                    )}
                  </div>
                  <div>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadAsset('logo', f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Téléverser</span>
                    </button>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">PNG, JPG ou WEBP</p>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-md border border-zinc-300 dark:border-zinc-700 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">Favicon navigateur</span>
                  {brand.faviconUrl && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAsset('favicon')}
                      className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer"
                    >
                      Réinitialiser
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 flex items-center justify-center overflow-hidden shrink-0">
                    {brand.faviconUrl ? (
                      <img src={brand.faviconUrl} alt="Favicon" className="h-7 w-7 object-contain" />
                    ) : (
                      <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">Défaut</span>
                    )}
                  </div>
                  <div>
                    <input
                      ref={faviconInputRef}
                      type="file"
                      accept=".png,.ico,.jpg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadAsset('favicon', f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => faviconInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Téléverser</span>
                    </button>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">ICO ou PNG carré</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Color pickers & presets */}
            <div className="space-y-3 pt-3 border-t border-zinc-200 dark:border-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-zinc-800 dark:text-zinc-200">Palette de couleurs</span>
                <div className="flex items-center gap-2">
                  {COLOR_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      title={p.name}
                      onClick={() => {
                        setPrimaryColor(p.primary);
                        setSecondaryColor(p.secondary);
                      }}
                      className="w-5 h-5 rounded-full border-2 border-white dark:border-zinc-800 shadow-xs cursor-pointer"
                      style={{ backgroundColor: p.primary }}
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Couleur principale</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={primaryColor}
                      onChange={(e) => setPrimaryColor(e.target.value)}
                      className="h-9 w-10 rounded cursor-pointer border border-zinc-400 dark:border-zinc-600 bg-transparent"
                    />
                    <input
                      type="text"
                      value={primaryColor}
                      onChange={(e) => setPrimaryColor(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 font-mono-tabular text-xs font-medium text-zinc-950 dark:text-zinc-50"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Couleur secondaire</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={secondaryColor}
                      onChange={(e) => setSecondaryColor(e.target.value)}
                      className="h-9 w-10 rounded cursor-pointer border border-zinc-400 dark:border-zinc-600 bg-transparent"
                    />
                    <input
                      type="text"
                      value={secondaryColor}
                      onChange={(e) => setSecondaryColor(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 font-mono-tabular text-xs font-medium text-zinc-950 dark:text-zinc-50"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Mode par défaut</label>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-zinc-200/80 dark:bg-zinc-800">
                    <button
                      type="button"
                      onClick={() => setThemeMode('light')}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                        themeMode === 'light'
                          ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-white shadow-2xs'
                          : 'text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5" />
                      <span>Clair</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setThemeMode('dark')}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                        themeMode === 'dark'
                          ? 'bg-white dark:bg-zinc-900 text-zinc-950 dark:text-white shadow-2xs'
                          : 'text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5" />
                      <span>Sombre</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Welcome & Legal texts */}
            <div className="space-y-4 pt-3 border-t border-zinc-200 dark:border-zinc-800">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Message d’accueil (page de connexion)
                </label>
                <textarea
                  rows={2}
                  value={welcomeMessage}
                  onChange={(e) => setWelcomeMessage(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Mention légale / Copyright (pied de page)
                </label>
                <input
                  type="text"
                  value={footerLegalText}
                  onChange={(e) => setFooterLegalText(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={savingBrand}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md text-sm font-semibold text-white bg-brand disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{savingBrand ? 'Enregistrement...' : 'Appliquer la personnalisation'}</span>
            </button>
          </div>
        </form>

        {/* Customizable Document Types */}
        <section className="xl:col-span-5 p-6 rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 space-y-5">
          <div>
            <h2 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Types de documents
            </h2>
          </div>

          <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-300 dark:border-zinc-700 rounded-md">
            {documentTypes.map((dt) => {
              const isEditing = editingTypeId === dt.id;
              return (
                <div key={dt.id} className="p-3 flex items-center justify-between gap-2">
                  {isEditing ? (
                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="color"
                        value={editingTypeColor}
                        onChange={(e) => setEditingTypeColor(e.target.value)}
                        className="h-7 w-8 rounded cursor-pointer border border-zinc-400 dark:border-zinc-600"
                      />
                      <input
                        type="text"
                        value={editingTypeLabel}
                        onChange={(e) => setEditingTypeLabel(e.target.value)}
                        className="flex-1 px-2.5 py-1 rounded border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-xs font-medium text-zinc-950 dark:text-zinc-50"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveTypeEdit(dt.id)}
                        className="px-2.5 py-1 rounded bg-brand text-white text-xs font-semibold cursor-pointer"
                      >
                        OK
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingTypeId(null)}
                        className="px-2 py-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300 cursor-pointer"
                      >
                        Annuler
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate" style={{ color: dt.color }}>
                          {dt.label}
                        </p>
                        <p className="text-xs font-mono-tabular font-medium text-zinc-600 dark:text-zinc-400">
                          {dt.documentCount ?? 0} document{(dt.documentCount ?? 0) > 1 ? 's' : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTypeId(dt.id);
                            setEditingTypeLabel(dt.label);
                            setEditingTypeColor(dt.color);
                          }}
                          className="px-2.5 py-1 rounded text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          Renommer
                        </button>
                        {(dt.documentCount ?? 0) === 0 && documentTypes.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteType(dt.id)}
                            title="Supprimer cette catégorie"
                            className="p-1.5 rounded text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <form onSubmit={handleAddType} className="flex items-center gap-2 pt-1">
            <input
              type="color"
              value={newTypeColor}
              onChange={(e) => setNewTypeColor(e.target.value)}
              title="Couleur de la catégorie"
              className="h-9 w-10 rounded cursor-pointer border border-zinc-400 dark:border-zinc-600 bg-transparent shrink-0"
            />
            <input
              type="text"
              value={newTypeLabel}
              onChange={(e) => setNewTypeLabel(e.target.value)}
              placeholder="Nouvelle catégorie (ex. Facture)"
              className="flex-1 px-3 py-2 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 text-sm text-zinc-950 dark:text-zinc-50"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-md text-sm font-semibold text-white bg-brand cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Ajouter</span>
            </button>
          </form>
        </section>
      </div>
      {/* Confirm delete site modal */}
      {confirmDeleteSite && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Envoyer « {confirmDeleteSite.name} » à la corbeille ?
            </h3>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Ce site ainsi que tous ses classeurs et documents seront déplacés dans la corbeille (conservés 30 jours avant suppression définitive).
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteSite(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleDeleteSite}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer"
              >
                Mettre à la corbeille
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm delete classeur modal */}
      {confirmDeleteClassification && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/65"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
              Envoyer « {confirmDeleteClassification.name} » à la corbeille ?
            </h3>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Ce classeur ainsi que toutes ses années, assurances, groupes et documents seront déplacés dans la corbeille (conservés 30 jours avant suppression définitive).
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteClassification(null)}
                className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleDeleteClassification}
                className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer"
              >
                Mettre à la corbeille
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full data reset modal (10-char alphanumeric code + 30s cancellable countdown) */}
      {resetModalOpen && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center p-4 bg-zinc-950/70"
          role="dialog"
          aria-modal="true"
          aria-label="Réinitialisation complète des données"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#161920] border border-zinc-300 dark:border-zinc-700 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-zinc-950 dark:text-zinc-50">
                  Réinitialiser toutes les données
                </h3>
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300 leading-relaxed">
                  Cette action supprimera définitivement tous les documents, classeurs, années, entreprises,
                  groupes, partages, utilisateurs secondaires, l’historique de traçabilité et les réglages de
                  personnalisation. Seul votre compte administrateur actif sera conservé.
                </p>
              </div>
            </div>

            {resetStage === 'loading' && (
              <div className="py-6 text-center text-sm font-medium text-zinc-600 dark:text-zinc-400">
                Génération du code de validation...
              </div>
            )}

            {resetStage === 'verify' && (
              <form onSubmit={handleValidateResetCode} className="space-y-4">
                <div className="p-3.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-center space-y-1.5">
                  <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Saisissez le code alphanumérique ci-dessous (10 caractères) pour confirmer :
                  </p>
                  <p className="font-mono-tabular text-xl font-bold tracking-[0.22em] text-red-700 dark:text-red-400 select-all">
                    {resetChallengeCode}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Code de validation (10 caractères alphanumériques)
                  </label>
                  <input
                    type="text"
                    autoFocus
                    maxLength={10}
                    value={resetCodeInput}
                    onChange={(e) => {
                      const next = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
                      setResetCodeInput(next);
                      if (resetError) setResetError(null);
                    }}
                    placeholder="EX: A1B2C3D4E5"
                    className="w-full px-3.5 py-2.5 rounded-md border border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-950 font-mono-tabular text-base font-bold tracking-[0.18em] text-center uppercase text-zinc-950 dark:text-zinc-50 focus:outline-none focus:border-red-600"
                  />
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-red-700 dark:text-red-400">{resetError || ''}</span>
                    <span className="font-mono-tabular font-semibold text-zinc-600 dark:text-zinc-400">
                      {resetCodeInput.length}/10
                    </span>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleCancelReset(false)}
                    className="px-4 py-2 rounded-md text-sm font-semibold border border-zinc-400 dark:border-zinc-600 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={resetCodeInput.length !== 10}
                    className="px-4 py-2 rounded-md text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-45 cursor-pointer"
                  >
                    Valider la réinitialisation
                  </button>
                </div>
              </form>
            )}

            {(resetStage === 'countdown' || resetStage === 'executing') && (
              <div className="space-y-4">
                <div className="p-4 rounded-md bg-red-50 dark:bg-red-950/35 border border-red-300 dark:border-red-900 text-center space-y-2.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-red-700 dark:text-red-400">
                    {resetStage === 'executing'
                      ? 'Suppression des données en cours...'
                      : 'Réinitialisation imminente'}
                  </p>
                  <p className="font-mono-tabular text-4xl font-bold text-red-700 dark:text-red-400">
                    {resetCountdown}s
                  </p>
                  <div className="w-full h-2 rounded-full bg-red-200 dark:bg-red-950 overflow-hidden">
                    <div
                      className="h-full bg-red-600 transition-all duration-1000 ease-linear"
                      style={{ width: `${Math.max(0, Math.min(100, (resetCountdown / 30) * 100))}%` }}
                    />
                  </div>
                  <p className="text-xs font-medium text-red-900 dark:text-red-200">
                    Vous pouvez encore annuler cette opération avant la fin du décompte.
                  </p>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={resetStage === 'executing'}
                    onClick={() => handleCancelReset(true)}
                    className="w-full px-4 py-2.5 rounded-md text-sm font-bold border-2 border-zinc-900 dark:border-zinc-200 bg-white dark:bg-zinc-900 text-zinc-950 dark:text-zinc-50 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                  >
                    Annuler la réinitialisation
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
