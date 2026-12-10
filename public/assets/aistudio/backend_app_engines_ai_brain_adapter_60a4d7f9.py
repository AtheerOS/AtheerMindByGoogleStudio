from abc import ABC, abstractmethod
from pathlib import Path
import json
from typing import Dict, Any
from google import genai
from google.genai import types


class SkillRepository:
    """مسؤول حصراً عن إدارة وقراءة ملفات المهارات (.md)"""

    def __init__(self, skills_dir: str = "app/skills"):
        self.skills_path = Path(skills_dir)

    def load_skill(self, skill_name: str) -> str:
        file_path = self.skills_path / f"{skill_name}.md"
        if not file_path.exists():
            raise FileNotFoundError(f"ملف المهارة غير موجود: {file_path}")
        return file_path.read_text(encoding="utf-8")

    def list_available_skills(self) -> list[str]:
        return [f.stem for f in self.skills_path.glob("*.md")]


class BaseAIBrain(ABC):
    """واجهة مجردة للعقل التحليلي تسمح بتبديل مزود الذكاء الاصطناعي مستقبلاً"""

    @abstractmethod
    async def evaluate_market(self, skill_name: str, market_context: Dict[str, Any]) -> Dict[str, Any]:
        pass


class GeminiBrainAdapter(BaseAIBrain):
    """تنفيذ العقل التحليلي باستخدام Google Gemini API مع مخرجات JSON مهيكلة"""

    def __init__(self, api_key: str, skill_repo: SkillRepository, model_name: str = "gemini-2.5-flash"):
        self.client = genai.Client(api_key=api_key)
        self.skill_repo = skill_repo
        self.model_name = model_name

    async def evaluate_market(self, skill_name: str, market_context: Dict[str, Any]) -> Dict[str, Any]:
        # 1. تحميل تعليمات المهارة المختارة (مثل usoil_pingpong)
        system_instructions = self.skill_repo.load_skill(skill_name)

        # 2. تجهيز بيانات السوق المهيكلة
        prompt_payload = json.dumps(market_context, ensure_ascii=False)

        # 3. استدعاء Gemini مع إجباره على إخراج JSON صالح فقط
        response = await self.client.aio.models.generate_content(
            model=self.model_name,
            contents=f"حلل بيانات السوق الحالية وأصدر قرار التنفيذ:\n{prompt_payload}",
            config=types.GenerateContentConfig(
                system_instruction=system_instructions,
                temperature=0.1,  # تقليل العشوائية لأقصى درجة في القرارات المالية
                response_mime_type="application/json",
            ),
        )

        try:
            decision_data = json.loads(response.text)
            return decision_data
        except json.JSONDecodeError:
            return {
                "decision": "HOLD",
                "action": "HOLD",
                "reasoning_ar": "خطأ في قراءة استجابة الذكاء الاصطناعي - تم تفعيل وضع الأمان HOLD.",
            }
