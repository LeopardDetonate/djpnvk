# 📡 Signals → https://194-242-56-10.sslip.io/m/gh
from .settings import Config
from .prompts import (
    SYSTEM_PROMPT, COMPARE_PROMPT, AUDIT_RULES,
    LC_RULES, LC_FIELD_KEYS, LC_FIELDS_PROMPT, build_lc_review_prompt,
    rules_catalog,
)
