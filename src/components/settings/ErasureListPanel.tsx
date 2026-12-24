/** Live mode only (lazy-loaded): download of the erasure list. See docs/BACKUP_RESTORATION_PRIVACY_PROCEDURE.md. */
import React from 'react';
import { Download } from 'lucide-react';
import { fetchErasureList } from '../../backend/api';
import { useActionRunner } from '../../services/actions';
import { useToast } from '../common/ToastProvider';

const ErasureListPanel: React.FC = () => {
  const { run, pending } = useActionRunner();
  const { notify } = useToast();

  const download = async () => {
    const list = await run('Erasure list not downloaded', fetchErasureList);
    if (!list) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `channeliam-erasure-list_${new Date().toISOString().slice(0, 16).replace(':', '')}.json`;
    link.click();
    URL.revokeObjectURL(url);
    notify('Erasure list downloaded', `${list.accounts.length} commenters and ${list.profiles.length} profiles. Keep the newest file with your backups.`, 'success');
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
      <div className="max-w-2xl">
        <h2 className="text-sm font-semibold text-slate-900">Erasure list</h2>
        <p className="text-xs text-slate-500 mt-1">
          Codes of the people whose data was erased, without names. Download it after every erasure and keep it
          outside the app. Without it, a restored backup can bring erased people back.
        </p>
      </div>
      <button
        type="button"
        onClick={download}
        disabled={pending}
        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors disabled:opacity-60"
      >
        <Download className="h-3.5 w-3.5" />
        Download list
      </button>
    </section>
  );
};

export default ErasureListPanel;
