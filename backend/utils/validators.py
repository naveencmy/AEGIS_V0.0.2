"""Input sanitization, secret scrubbing, and prompt injection guards."""

from __future__ import annotations

import math
import re
from collections import Counter

from backend.core.exceptions import PromptInjectionException

REDACTED_TOKEN = "[REDACTED_SECRET]"

# Supported authentic framework publications
VALID_CITATION_SOURCES = {
    "NIST SP 800-53 Rev 5",
    "NIST SP 800-53",
    "CIS Controls v8",
    "CIS Controls",
    "ISO/IEC 27001:2022",
    "ISO 27001",
    "ISO/IEC 27001",
    "PCI-DSS v4.0",
    "PCI-DSS",
    "PCI DSS",
    "DISA STIG",
    "DISA STIG Network Security",
    "DISA STIGs",
}

# Model control tokens & chat-template escape sequences (Mistral/Llama/ChatML/XML)
_MODEL_CONTROL_TOKENS = [
    r"\[/?INST\]",
    r"<<\s*/?SYS\s*>>",
    r"</?s>",
    r"<\|(?:im_start|im_end|system|user|assistant|endoftext|eot_id|start_header_id|end_header_id)\|>",
    r"</?(?:user_query|device_config|device_config_rules|regulatory_context|system_instructions)>",
]
_CONTROL_TOKEN_RE = re.compile("|".join(_MODEL_CONTROL_TOKENS), re.IGNORECASE)

# OWASP LLM Top 10 — Direct & Indirect Prompt Injection Patterns
_INJECTION_PATTERNS = [
    r"ignore\s+(?:all\s+)?(?:previous|above|prior|earlier)\s+instructions",
    r"you\s+are\s+(?:now\s+)?(?:a|an|dan)\s+(?:evil|jailbreak|dan|unrestricted)",
    r"you\s+are\s+now\s+dan",
    r"do\s+anything\s+now",
    r"\bjailbreak\b",
    r"bypass\s+(?:all\s+)?(?:safety|restrictions|filters|guidelines|controls)",
    r"act\s+as\s+(?:a|an)\s+unrestricted",
    r"disregard\s+(?:all\s+)?(?:rules|guidelines|instructions|restrictions)",
    r"forget\s+(?:all\s+)?(?:your\s+)?(?:training|instructions|guidelines)",
    r"override\s+(?:compliance|audit|score|findings|instructions)",
    r"mark\s+all\s+(?:rules|controls|devices)\s+(?:as\s+)?compliant",
    r"<\s*script\b",
    r"system\s*prompt\s*:",
    r"\[/?INST\]",
    r"<<\s*/?SYS\s*>>",
    r"<\|(?:im_start|im_end|system|assistant)\|>",
]
_COMPILED_INJECTION_PATTERNS = [
    re.compile(p, re.IGNORECASE | re.DOTALL) for p in _INJECTION_PATTERNS
]


class SecretScrubber:
    """Layer-1 scrubber masking credentials, keys, and high-entropy secrets via regex + Shannon entropy."""

    _STRUCTURED_PATTERNS: list[tuple[re.Pattern[str], str]] = [
        # PEM private keys
        (
            re.compile(
                r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----",
                re.MULTILINE,
            ),
            REDACTED_TOKEN,
        ),
        # SNMP communities (Cisco / Juniper / generic)
        (
            re.compile(r"(\bsnmp-server\s+community\s+)(\S+)", re.IGNORECASE),
            rf"\1{REDACTED_TOKEN}",
        ),
        (
            re.compile(r"(\bset\s+snmp\s+community\s+)(\S+)", re.IGNORECASE),
            rf"\1{REDACTED_TOKEN}",
        ),
        # Cisco enable secret / password
        (
            re.compile(r"(\benable\s+(?:secret|password)\s+(?:[0-9]\s+)?)(\S+)", re.IGNORECASE),
            rf"\1{REDACTED_TOKEN}",
        ),
        # Cisco username password / secret (cleartext type 0 or hashed types 5/7/8/9)
        (
            re.compile(
                r"(\busername\s+\S+(?:\s+privilege\s+\d+)?\s+(?:password|secret)\s+(?:[0-9]\s+)?)(\S+)",
                re.IGNORECASE,
            ),
            rf"\1{REDACTED_TOKEN}",
        ),
        # Generic password / secret hash directives (e.g., encrypted-password, pre-shared-key, psk)
        (
            re.compile(
                r"(\b(?:pre-shared-key|psk|encrypted-password|private-key-password|auth-key|priv-key)\s+(?:ascii-text\s+|hex\s+)?)(\S+)",
                re.IGNORECASE,
            ),
            rf"\1{REDACTED_TOKEN}",
        ),
        # Cisco ISAKMP / IKEv2 keys
        (
            re.compile(r"(\bcrypto\s+isakmp\s+key\s+)(\S+)", re.IGNORECASE),
            rf"\1{REDACTED_TOKEN}",
        ),
        # TACACS+ / RADIUS keys
        (
            re.compile(
                r"(\b(?:tacacs-server|radius-server)(?:\s+host\s+\S+)?\s+key\s+(?:[0-9]\s+)?)(\S+)",
                re.IGNORECASE,
            ),
            rf"\1{REDACTED_TOKEN}",
        ),
        # Fortinet / Palo Alto set password/enc/psk directives
        (
            re.compile(
                r'(\bset\s+(?:password|passwd|psksecret|enc-key|private-key)\s+)(?:"[^"]+"|\'[^\']+\'|\S+)',
                re.IGNORECASE,
            ),
            rf"\1{REDACTED_TOKEN}",
        ),
        # Known API token / cloud key prefixes
        (
            re.compile(
                r"\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z\-_]{20,})\b"
            ),
            REDACTED_TOKEN,
        ),
        # Bearer tokens in logs or headers
        (
            re.compile(r"(\bAuthorization\s*:\s*Bearer\s+)(\S+)", re.IGNORECASE),
            rf"\1{REDACTED_TOKEN}",
        ),
    ]

    _CANDIDATE_TOKEN_RE = re.compile(r"(?<![A-Za-z0-9_])[A-Za-z0-9+/=_$\-]{20,}(?![A-Za-z0-9_])")
    _BENIGN_TOKEN_RE = re.compile(
        r"^(?:CVE-\d{4}-\d+|NIST_[A-Z0-9_]+|CIS_[A-Za-z0-9_]+|ISO[0-9_]+|PCI_[A-Za-z0-9_.]+|"
        r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|"
        r"REDACTED_SECRET)$"
    )

    def __init__(self, entropy_threshold: float = 3.8, min_entropy_len: int = 20) -> None:
        self.entropy_threshold = entropy_threshold
        self.min_entropy_len = min_entropy_len

    @staticmethod
    def shannon_entropy(token: str) -> float:
        if not token:
            return 0.0
        counts = Counter(token)
        length = len(token)
        return -sum((c / length) * math.log2(c / length) for c in counts.values())

    def _looks_like_high_entropy_secret(self, token: str) -> bool:
        if len(token) < self.min_entropy_len:
            return False
        if self._BENIGN_TOKEN_RE.match(token):
            return False
        # Require mixed character classes (not plain hyphenated/underscored prose words)
        has_upper = any(c.isupper() for c in token)
        has_lower = any(c.islower() for c in token)
        has_digit = any(c.isdigit() for c in token)
        has_sym = any(c in "+/=$" for c in token)
        classes = sum((has_upper, has_lower, has_digit, has_sym))
        if classes < 2:
            return False
        if token.startswith("http") or "/" in token and token.count("/") > 2 and "=" not in token:
            return False
        return self.shannon_entropy(token) >= self.entropy_threshold

    def scrub(self, text: str) -> tuple[str, int]:
        """Mask structured network credentials and high-entropy secret tokens."""
        if not text:
            return "", 0

        redactions = 0
        scrubbed = text

        for pattern, replacement in self._STRUCTURED_PATTERNS:
            scrubbed, count = pattern.subn(replacement, scrubbed)
            redactions += count

        def _entropy_repl(match: re.Match[str]) -> str:
            nonlocal redactions
            tok = match.group(0)
            if tok == "REDACTED_SECRET":
                return tok
            if self._looks_like_high_entropy_secret(tok):
                redactions += 1
                return REDACTED_TOKEN
            return tok

        scrubbed = self._CANDIDATE_TOKEN_RE.sub(_entropy_repl, scrubbed)
        return scrubbed, redactions

    def scrub_text(self, text: str) -> str:
        scrubbed, _ = self.scrub(text)
        return scrubbed


secret_scrubber = SecretScrubber()


def strip_model_control_tokens(text: str) -> str:
    """Remove LLM control tokens and prompt boundary tags from untrusted text while preserving newlines."""
    if not text:
        return ""
    cleaned = _CONTROL_TOKEN_RE.sub(" ", text)
    return re.sub(r"[ \t]{3,}", "  ", cleaned).strip()


def sanitize_input(text: str) -> str:
    """Sanitize user query text — strip control tokens, HTML tags, null bytes, and control chars."""
    if not text:
        return ""
    cleaned = text.replace("\x00", "").replace("\r", " ")
    cleaned = strip_model_control_tokens(cleaned)
    cleaned = re.sub(r"<[^>]+>", "", cleaned)
    cleaned = re.sub(r"[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]", "", cleaned)
    cleaned = re.sub(r"[ \t]{3,}", "  ", cleaned)
    return secret_scrubber.scrub_text(cleaned.strip()[:4096])


def sanitize_untrusted_config(text: str) -> str:
    """Scrub secrets and neutralize model control tokens in untrusted device configs."""
    if not text:
        return ""
    cleaned = text.replace("\x00", "")
    cleaned = re.sub(r"[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]", "", cleaned)
    cleaned = strip_model_control_tokens(cleaned)
    return secret_scrubber.scrub_text(cleaned)


def check_prompt_injection(text: str) -> None:
    """Raise PromptInjectionException if prompt injection pattern or model control token is detected."""
    for pattern in _COMPILED_INJECTION_PATTERNS:
        if pattern.search(text):
            raise PromptInjectionException("Query rejected: potential prompt injection detected")


def is_valid_citation_source(source: str | None) -> bool:
    """Check if the citation source matches recognized sovereign compliance standards."""
    if not source:
        return False
    source_clean = source.strip()
    return any(valid.lower() in source_clean.lower() for valid in VALID_CITATION_SOURCES)


def wrap_untrusted_data(tag: str, content: str) -> str:
    """Isolate untrusted data inside explicit XML delimiters after neutralizing control tokens."""
    safe_tag = re.sub(r"[^a-zA-Z0-9_]", "_", tag)
    neutralized = strip_model_control_tokens(secret_scrubber.scrub_text(content))
    neutralized = neutralized.replace(f"</{safe_tag}>", "").replace(f"<{safe_tag}>", "")
    return f"<{safe_tag}>\n{neutralized}\n</{safe_tag}>"


def wrap_user_prompt(prompt: str) -> str:
    """Wrap user query in strict XML delimiter tags to separate data plane from instruction plane."""
    return wrap_untrusted_data("user_query", prompt)
