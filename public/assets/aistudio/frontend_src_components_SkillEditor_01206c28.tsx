import React, { useState } from 'react';
import { FileCode2, Save, Check } from 'lucide-react';

interface SkillEditorProps {
  skillName: string;
  initialContent: string;
  onSaveSkill: (skillName: string, content: string) => Promise<void>;
  onClose: () => void;
}

export const SkillEditor: React.FC<SkillEditorProps> = ({
  skillName,
  initialContent,
  onSaveSkill,
  onClose,
}) => {
  const [content, setContent] = useState<string>(initialContent);
  const [isSaved, setIsSaved] = useState<boolean>(false);

  const handleSave = async () => {
    await onSaveSkill(skillName, content);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 3000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" dir="rtl">
      <div className="bg-[#111622] border border-slate-700 rounded-2xl w-full max-w-3xl flex flex-col max-h-[85vh] shadow-2xl">
        
        <div className="flex items-center justify-between p-4 border-b border-slate-800">
          <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
            <FileCode2 className="w-5 h-5" />
            <span>محرر تعليمات المهارة: <span className="font-mono text-white">{skillName}.md</span></span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white text-sm px-2">✕</button>
        </div>

        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          dir="ltr"
          className="flex-1 bg-[#0B0E14] text-slate-200 font-mono text-xs p-4 focus:outline-none resize-none leading-relaxed"
        />

        <div className="p-4 border-t border-slate-800 flex items-center justify-between">
          <span className="text-xs text-slate-400">
            أي تعديل هنا يُطبق فوراً على عقل أثير في الدورة القادمة دون إعادة تشغيل.
          </span>
          <div className="flex items-center gap-3">
            <button onClick={onClose} className="px-4 py-2 bg-slate-800 rounded-lg text-xs text-slate-300">
              إغلاق
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-2 px-5 py-2 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold rounded-lg text-xs transition"
            >
              {isSaved ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              {isSaved ? 'تم الحفظ بنجاح' : 'حفظ التعديلات'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
