import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Printer, Download, ArrowLeft, Filter, FileSpreadsheet, AlertTriangle, Columns3, RotateCcw, Check, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { AccessDenied } from './AccessDenied';
import { formatPhoneDisplay, phoneLast4 } from '../lib/phoneFormat';
import {
  PRINT_COLUMNS,
  type ColumnSelection,
  getDefaultColumnSelection,
  loadColumnSelection,
  saveColumnSelection,
  getVisibleColumns,
  isSMCellPhoneVisible,
} from '../lib/printColumns';

interface ExportLocation {
  id: string;
  storeNumber: string;
  name: string;
  kind: string;
  address: string;
  suite: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  phoneFormatted: string;
  sharedInboxEmail: string;
  regionId: string;
  regionName: string;
  districtId: string;
  districtName: string;
  storeManager: string;
  storeManagerStatus: 'filled' | 'vacant';
  storeManagerPhone: string;
  storeManagerMobile: string;
  districtManager: string;
  districtManagerStatus: 'filled' | 'vacant';
  assistantStoreManagers: string[];
  asmStatus: 'filled' | 'vacant';
  keyHolders: string[];
  khStatus: 'filled' | 'vacant';
  lifecycle: string;
}

interface DistrictGroup {
  id: string;
  name: string;
  districtManager: string;
  stores: ExportLocation[];
}

interface ExportData {
  generatedAt: string;
  locationCount: number;
  canViewMobilePhones: boolean;
  districts: DistrictGroup[];
}

function canAccessExports(role: string | undefined): boolean {
  return ['Leader', 'Steward', 'Admin'].includes(role || '');
}

function formatAddress(store: ExportLocation): string {
  if (!store.address) return '—';
  const suiteFormatted = store.suite
    ? /^(Suite|Ste|Floor|Unit)\b/i.test(store.suite)
      ? `, ${store.suite}`
      : ` #${store.suite}`
    : '';
  return `${store.address}${suiteFormatted}`;
}

function formatPersonList(list: string[] | undefined): string {
  if (!list || list.length === 0) return '—';
  return list.join(', ');
}

export function PrintableDirectoryView() {
  useDocumentTitle('Print / Export');
  
  const [loading, setLoading] = useState(true);
  const [preparing, setPreparing] = useState(false);
  const [exportToken, setExportToken] = useState<string | null>(null);
  const [exportData, setExportData] = useState<ExportData | null>(null);
  const [districtFilter, setDistrictFilter] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);
  const [columnPickerOpen, setColumnPickerOpen] = useState(false);
  const [columnSelection, setColumnSelection] = useState<ColumnSelection>({});
  
  const columnPickerRef = useRef<HTMLDivElement>(null);
  const columnButtonRef = useRef<HTMLButtonElement>(null);
  
  const { getIdToken, authUser } = useAuth();
  const navigate = useNavigate();
  
  const hasAccess = canAccessExports(authUser?.role);
  const canViewMobilePhones = exportData?.canViewMobilePhones ?? false;

  // Initialize column selection when export data loads
  useEffect(() => {
    if (exportData) {
      setColumnSelection(loadColumnSelection(exportData.canViewMobilePhones));
    }
  }, [exportData]);

  // Handle Escape key and click outside for column picker
  useEffect(() => {
    if (!columnPickerOpen) return;
    
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setColumnPickerOpen(false);
        columnButtonRef.current?.focus();
      }
    }
    
    function handleClickOutside(e: MouseEvent) {
      if (
        columnPickerRef.current &&
        !columnPickerRef.current.contains(e.target as Node) &&
        columnButtonRef.current &&
        !columnButtonRef.current.contains(e.target as Node)
      ) {
        setColumnPickerOpen(false);
      }
    }
    
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [columnPickerOpen]);

  const prepareExport = useCallback(async () => {
    try {
      setPreparing(true);
      setError(null);
      const token = await getIdToken();
      
      const response = await fetch('/api/app/exports/locations/prepare', {
        method: 'POST',
        headers: { 
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      
      if (!response.ok) {
        throw new Error('Failed to prepare export');
      }
      
      const { token: exportToken } = await response.json();
      setExportToken(exportToken);
      
      const dataResponse = await fetch(`/api/app/exports/locations/${exportToken}/pdf-data`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      
      if (!dataResponse.ok) {
        throw new Error('Failed to get export data');
      }
      
      const data = await dataResponse.json();
      setExportData(data);
    } catch (err) {
      console.error('Export prepare error:', err);
      setError('Failed to prepare export. Please try again.');
    } finally {
      setPreparing(false);
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    if (hasAccess) {
      prepareExport();
    } else {
      setLoading(false);
    }
  }, [prepareExport, hasAccess]);

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadCsv = async () => {
    if (!exportToken) return;
    
    try {
      const token = await getIdToken();
      const response = await fetch(`/api/app/exports/locations/${exportToken}/csv`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      
      if (!response.ok) {
        if (response.status === 410) {
          setError('Export expired. Refreshing...');
          prepareExport();
          return;
        }
        throw new Error('Download failed');
      }
      
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `shiekh_store_directory_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Download error:', err);
      setError('Failed to download CSV. Please try again.');
    }
  };

  const handleColumnToggle = (columnId: string) => {
    const col = PRINT_COLUMNS.find(c => c.id === columnId);
    if (!col || col.locked) return;
    if (col.requiresMobileAccess && !canViewMobilePhones) return;
    
    const newSelection = {
      ...columnSelection,
      [columnId]: !columnSelection[columnId],
    };
    setColumnSelection(newSelection);
    saveColumnSelection(newSelection);
  };

  const handleResetColumns = () => {
    const defaults = getDefaultColumnSelection(canViewMobilePhones);
    setColumnSelection(defaults);
    saveColumnSelection(defaults);
  };

  const filteredDistricts = exportData?.districts.filter(d => 
    districtFilter === 'all' || d.id === districtFilter
  ) || [];

  const totalStores = filteredDistricts.reduce((sum, d) => sum + (d.stores?.length ?? 0), 0);
  const currentDate = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const visibleColumns = getVisibleColumns(columnSelection, canViewMobilePhones);
  const showSMCellColumn = isSMCellPhoneVisible(columnSelection, canViewMobilePhones);

  // Render cell content based on column ID
  const renderCellContent = (columnId: string, store: ExportLocation): React.ReactNode => {
    switch (columnId) {
      case 'storeNumber':
        return store.storeNumber;
      case 'name':
        return store.name;
      case 'address':
        return formatAddress(store);
      case 'city':
        return store.city || '—';
      case 'state':
        return store.state || '—';
      case 'phone':
        return store.phoneFormatted || '—';
      case 'storeManager':
        if (store.storeManagerStatus === 'vacant') {
          return <span className="text-red-600 font-semibold text-[7px] print:text-[6px]">VACANT</span>;
        }
        return (
          <>
            {store.storeManager || '—'}
            {/* Show inline mobile badge only when SM Cell column is OFF */}
            {!showSMCellColumn && canViewMobilePhones && store.storeManagerMobile && (
              <span className="text-[7px] print:text-[6px] text-gray-500 ml-1">
                📱{phoneLast4(store.storeManagerMobile)}
              </span>
            )}
          </>
        );
      case 'smCellPhone':
        if (store.storeManagerStatus === 'vacant') return '—';
        return formatPhoneDisplay(store.storeManagerMobile);
      case 'smWorkPhone':
        if (store.storeManagerStatus === 'vacant') return '—';
        return formatPhoneDisplay(store.storeManagerPhone);
      case 'zip':
        return store.zip || '—';
      case 'storeEmail':
        return store.sharedInboxEmail || '—';
      case 'assistantManagers':
        if (store.asmStatus === 'vacant' || !store.assistantStoreManagers?.length) {
          return <span className="text-red-600 font-semibold text-[7px] print:text-[6px]">VACANT</span>;
        }
        return formatPersonList(store.assistantStoreManagers);
      case 'keyHolders':
        if (store.khStatus === 'vacant' || !store.keyHolders?.length) {
          return '—';
        }
        return formatPersonList(store.keyHolders);
      default:
        return '—';
    }
  };

  // Mobile card content for a single column
  const renderMobileCardRow = (columnId: string, label: string, store: ExportLocation): React.ReactNode => {
    if (columnId === 'storeNumber' || columnId === 'name') return null; // These are in the header
    
    const content = renderCellContent(columnId, store);
    if (content === '—' && (columnId === 'zip' || columnId === 'storeEmail' || columnId === 'keyHolders')) {
      return null; // Skip empty optional fields in mobile
    }
    
    return (
      <div key={columnId} className="flex justify-between text-xs gap-2">
        <span className="text-gray-500 flex-shrink-0">{label}:</span>
        <span className="text-gray-900 text-right truncate">{content}</span>
      </div>
    );
  };

  // Column width classes for consistent sizing
  const getColumnWidthClass = (columnId: string): string => {
    switch (columnId) {
      case 'storeNumber':
        return 'w-[32px] print:w-[28px] min-w-[32px] print:min-w-[28px]';
      case 'name':
        return 'max-w-[100px] print:max-w-[85px]';
      case 'address':
        return 'max-w-[130px] print:max-w-[110px]';
      case 'city':
        return 'w-[70px] print:w-[60px] max-w-[70px] print:max-w-[60px]';
      case 'state':
        return 'w-[24px] print:w-[22px] min-w-[24px] print:min-w-[22px]';
      case 'phone':
        return 'w-[90px] print:w-[80px] min-w-[90px] print:min-w-[80px]';
      case 'storeManager':
        return 'max-w-[110px] print:max-w-[95px]';
      case 'smCellPhone':
        return 'w-[90px] print:w-[80px] min-w-[90px] print:min-w-[80px]';
      case 'smWorkPhone':
        return 'w-[90px] print:w-[80px] min-w-[90px] print:min-w-[80px]';
      case 'zip':
        return 'w-[42px] print:w-[38px] min-w-[42px] print:min-w-[38px]';
      case 'storeEmail':
        return 'max-w-[140px] print:max-w-[120px]';
      case 'assistantManagers':
        return 'max-w-[120px] print:max-w-[100px]';
      case 'keyHolders':
        return 'max-w-[120px] print:max-w-[100px]';
      default:
        return '';
    }
  };

  // Cell styling based on column type
  const getCellStyleClass = (columnId: string): string => {
    const base = 'py-px px-0.5';
    switch (columnId) {
      case 'storeNumber':
        return `${base} font-mono font-bold text-gray-900 whitespace-nowrap text-right tabular-nums`;
      case 'name':
        return `${base} font-medium text-gray-900 truncate`;
      case 'address':
        return `${base} text-gray-600 truncate`;
      case 'city':
        return `${base} text-gray-800 whitespace-nowrap truncate`;
      case 'state':
        return `${base} text-gray-700 font-bold whitespace-nowrap text-center`;
      case 'phone':
      case 'smCellPhone':
      case 'smWorkPhone':
        return `${base} font-mono text-gray-900 whitespace-nowrap text-[8px] print:text-[7px] tabular-nums`;
      case 'zip':
        return `${base} font-mono text-gray-700 whitespace-nowrap text-[8px] print:text-[7px] tabular-nums`;
      case 'storeManager':
      case 'assistantManagers':
      case 'keyHolders':
        return `${base} text-gray-700 truncate`;
      case 'storeEmail':
        return `${base} text-gray-600 truncate text-[8px] print:text-[7px]`;
      default:
        return base;
    }
  };

  if (!hasAccess) {
    return <AccessDenied />;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Preparing export...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto" />
          <p className="mt-4 text-gray-600">{error}</p>
          <button
            onClick={prepareExport}
            className="mt-4 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!exportData || exportData.locationCount === 0) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <FileSpreadsheet className="w-12 h-12 text-gray-300 mx-auto" />
          <p className="mt-4 text-gray-900 font-medium">No locations to export</p>
          <p className="mt-2 text-gray-600 text-sm">There are no active stores in the directory.</p>
          <button
            onClick={() => navigate('/')}
            className="mt-4 flex items-center gap-2 mx-auto px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Directory
          </button>
        </div>
      </div>
    );
  }

  const columnPickerId = 'column-picker-menu';

  return (
    <div className="min-h-screen bg-gray-50 print:bg-white overflow-x-hidden">
      {/* Controls - Hidden in print */}
      <div className="print:hidden bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-[1200px] mx-auto px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => navigate('/')}
              aria-label="Back to Directory"
              className="flex items-center gap-2 text-gray-600 hover:text-gray-900 min-h-[44px]"
            >
              <ArrowLeft className="w-5 h-5" aria-hidden="true" />
              <span className="hidden sm:inline" aria-hidden="true">Back to Directory</span>
            </button>
            <h1 className="sr-only">Print and Export Directory</h1>

            <div className="flex items-center gap-2 text-sm text-gray-600 flex-1 min-w-0">
              <Filter className="w-4 h-4 flex-shrink-0" />
              <select
                value={districtFilter}
                onChange={(e) => setDistrictFilter(e.target.value)}
                aria-label="Filter by district"
                className="border border-gray-300 rounded-lg px-3 py-2 text-sm min-w-0 flex-1 sm:flex-initial sm:w-auto min-h-[44px]"
              >
                <option value="all">All ({exportData?.locationCount || 0})</option>
                {exportData?.districts.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.stores?.length ?? 0})
                  </option>
                ))}
              </select>

              {/* Columns Picker Button */}
              <div className="relative">
                <button
                  ref={columnButtonRef}
                  onClick={() => setColumnPickerOpen(!columnPickerOpen)}
                  aria-expanded={columnPickerOpen}
                  aria-controls={columnPickerId}
                  aria-haspopup="true"
                  className={`flex items-center gap-2 px-3 py-2 border rounded-lg text-sm min-h-[44px] transition-colors ${
                    columnPickerOpen
                      ? 'border-blue-500 bg-blue-50 text-blue-700'
                      : 'border-gray-300 hover:bg-gray-50 text-gray-700'
                  }`}
                >
                  <Columns3 className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Columns</span>
                </button>

                {columnPickerOpen && (
                  <div
                    ref={columnPickerRef}
                    id={columnPickerId}
                    role="menu"
                    aria-label="Column visibility options"
                    className="absolute left-0 top-full mt-1 w-64 bg-white rounded-lg shadow-xl border border-gray-200 py-2 z-50"
                  >
                    <div className="px-3 pb-2 mb-2 border-b border-gray-100">
                      <p className="text-xs text-gray-500">
                        <Lock className="w-3 h-3 inline mr-1" />
                        # and Store Name are always shown
                      </p>
                    </div>

                    <div className="max-h-64 overflow-y-auto">
                      {PRINT_COLUMNS.filter(col => !col.locked).map(col => {
                        const isDisabled = col.requiresMobileAccess && !canViewMobilePhones;
                        const isChecked = columnSelection[col.id] === true;
                        
                        if (isDisabled) return null;
                        
                        return (
                          <button
                            key={col.id}
                            role="menuitemcheckbox"
                            aria-checked={isChecked}
                            onClick={() => handleColumnToggle(col.id)}
                            className="w-full px-3 py-2 text-left text-sm flex items-center gap-3 hover:bg-gray-50 text-gray-700 min-h-[40px]"
                          >
                            <span className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 ${
                              isChecked
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-gray-300'
                            }`}>
                              {isChecked && <Check className="w-3 h-3" />}
                            </span>
                            <span>{col.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-2 mt-2 border-t border-gray-100 px-3">
                      <button
                        onClick={handleResetColumns}
                        className="w-full px-3 py-2 text-left text-sm flex items-center gap-2 hover:bg-gray-50 text-gray-600 rounded min-h-[40px]"
                      >
                        <RotateCcw className="w-4 h-4" />
                        Reset to default
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-2 flex-shrink-0">
              <button
                onClick={handleDownloadCsv}
                disabled={preparing}
                aria-label="Download CSV"
                className="flex items-center justify-center gap-2 px-3 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 text-sm min-h-[44px]"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline" aria-hidden="true">CSV</span>
              </button>

              <button
                onClick={handlePrint}
                aria-label="Print directory"
                className="flex items-center justify-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm min-h-[44px]"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline" aria-hidden="true">Print</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Printable Content */}
      <div 
        className="max-w-[1200px] mx-auto p-4 print:p-0 print:max-w-none sm:overflow-x-auto"
        tabIndex={0}
        role="region"
        aria-label="Printable directory content"
      >
        <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6 print:border-none print:rounded-none print:shadow-none print:p-[0.15in] sm:min-w-[585px]">
          {/* Header */}
          <div className="mb-2 print:mb-1 flex items-center justify-between border-b-2 border-gray-900 pb-1">
            <div className="flex items-center gap-2">
              <img 
                src="/shiekh-logo.svg" 
                alt="Shiekh" 
                className="h-5 print:h-4"
              />
              <span className="text-sm print:text-[10px] font-bold tracking-tight text-gray-600 uppercase">
                Store Directory
              </span>
            </div>
            <div className="text-right">
              <span className="text-[9px] print:text-[8px] font-bold text-gray-900 font-mono tabular-nums">
                {totalStores} Stores
              </span>
              <span className="text-[8px] print:text-[7px] text-gray-500 ml-2">
                {currentDate}
              </span>
            </div>
          </div>

          {/* Role Notice */}
          {!exportData?.canViewMobilePhones && (
            <div className="mb-1 print:mb-0.5 text-[8px] print:text-[7px] text-amber-700 bg-amber-50 px-1 py-0.5 rounded print:hidden">
              Mobile numbers restricted to authorized roles.
            </div>
          )}

          {/* Districts */}
          <div className="print:space-y-0">
            {filteredDistricts.map(district => (
              <div key={district.id}>
                {/* District Header */}
                <div className="flex items-center justify-between border-y border-gray-300 bg-gray-100 px-1 py-0.5 print:py-px text-[9px] print:text-[8px] font-bold text-gray-900">
                  <span className="uppercase tracking-wide text-red-700">
                    {district.name} ({district.stores?.length ?? 0})
                  </span>
                  <span className="text-gray-700 text-[8px] print:text-[7px] font-medium">
                    DM: {district.districtManager ? (
                      <strong className="text-gray-900">{district.districtManager}</strong>
                    ) : (
                      <strong className="text-red-600">VACANT</strong>
                    )}
                  </span>
                </div>

                {/* Mobile Card View (below 640px) */}
                <div className="sm:hidden space-y-2 py-2">
                  {(district.stores ?? []).map((store) => (
                    <div 
                      key={store.id}
                      className="bg-gray-50 rounded-lg p-3 border border-gray-200"
                    >
                      <div className="flex items-baseline justify-between gap-2 mb-2">
                        <span className="font-mono font-bold text-gray-900 tabular-nums">#{store.storeNumber}</span>
                        <span className="text-xs font-medium text-gray-900 truncate">{store.name}</span>
                      </div>
                      <div className="space-y-1">
                        {visibleColumns.map(col => renderMobileCardRow(col.id, col.label, store))}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Stores Table (640px and above) */}
                <table className="hidden sm:table w-full text-left text-[9px] print:text-[8px] border-collapse table-fixed">
                  <thead>
                    <tr className="border-b border-gray-200 text-gray-500 uppercase text-[7px] print:text-[6px] tracking-wide font-semibold">
                      {visibleColumns.map(col => (
                        <th 
                          key={col.id} 
                          className={`py-px px-0.5 ${getColumnWidthClass(col.id)} ${
                            col.id === 'storeNumber' ? 'text-right' : ''
                          } ${col.id === 'state' ? 'text-center' : ''}`}
                        >
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="font-normal">
                    {(district.stores ?? []).map((store, idx) => (
                      <tr
                        key={store.id}
                        className={`print:break-inside-avoid ${idx % 2 === 1 ? 'bg-gray-50/40' : ''}`}
                      >
                        {visibleColumns.map(col => (
                          <td 
                            key={col.id} 
                            className={`${getCellStyleClass(col.id)} ${getColumnWidthClass(col.id)}`}
                          >
                            {renderCellContent(col.id, store)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>

          {/* Footer */}
          <div className="mt-1 print:mt-0.5 flex items-center justify-between border-t border-gray-300 pt-1 print:pt-0.5 text-[8px] print:text-[7px] text-gray-500">
            <div>
              {authUser?.email || 'User'}
            </div>
            <div>
              Shiekh Confidential • {currentDate}
            </div>
          </div>
        </div>
      </div>

      {/* Print Styles */}
      <style>{`
        @media print {
          @page {
            size: letter landscape;
            margin: 0.15in 0.1in;
          }
          body {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            font-size: 8px !important;
            line-height: 1.1 !important;
          }
          table {
            border-collapse: collapse;
            table-layout: fixed;
            width: 100%;
          }
          tr {
            break-inside: avoid;
          }
          td, th {
            padding: 1px 2px !important;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .truncate {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }
          .tabular-nums {
            font-variant-numeric: tabular-nums;
          }
        }
      `}</style>
    </div>
  );
}
