"""Everyday object vocabulary, category taxonomy, and selectable detection modes for NaviVision AI."""

from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any, Dict, List, Optional, Tuple


@dataclass(frozen=True)
class VocabularyItem:
    prompt: str
    label: str
    category: str
    important: bool = False


# Complete everyday taxonomy requested across 10 domains + person awareness.
# Prompts are concise visual noun phrases aligned with CLIP / YOLO-World pretraining.
EVERYDAY_ITEMS: Tuple[VocabularyItem, ...] = (
    # Core human & household pet awareness
    VocabularyItem("person", "person", "people", important=True),
    VocabularyItem("cat", "cat", "home", important=False),
    VocabularyItem("dog", "dog", "home", important=True),
    # Home Objects
    VocabularyItem("chair", "chair", "home", important=True),
    VocabularyItem("table", "table", "home", important=True),
    VocabularyItem("sofa", "sofa", "home", important=False),
    VocabularyItem("bed", "bed", "home", important=False),
    VocabularyItem("door", "door", "home", important=True),
    VocabularyItem("window", "window", "home", important=False),
    VocabularyItem("ceiling fan", "fan", "home", important=False),
    VocabularyItem("clock", "clock", "home", important=False),
    VocabularyItem("trash can", "dustbin", "home", important=False),
    VocabularyItem("cabinet", "cabinet", "home", important=False),
    VocabularyItem("shelf", "shelf", "home", important=False),
    VocabularyItem("mirror", "mirror", "home", important=False),
    VocabularyItem("lamp", "lamp", "home", important=False),
    VocabularyItem("pillow", "pillow", "home", important=False),
    VocabularyItem("blanket", "blanket", "home", important=False),
    # Personal Belongings
    VocabularyItem("keys", "keys", "personal", important=True),
    VocabularyItem("wallet", "wallet", "personal", important=True),
    VocabularyItem("purse", "purse", "personal", important=True),
    VocabularyItem("handbag", "handbag", "personal", important=False),
    VocabularyItem("backpack", "backpack", "personal", important=True),
    VocabularyItem("eyeglasses", "spectacles", "personal", important=True),
    VocabularyItem("sunglasses", "sunglasses", "personal", important=False),
    VocabularyItem("wristwatch", "wristwatch", "personal", important=False),
    VocabularyItem("id card", "id card", "personal", important=True),
    VocabularyItem("umbrella", "umbrella", "personal", important=False),
    VocabularyItem("shoes", "shoes", "personal", important=False),
    VocabularyItem("slippers", "slippers", "personal", important=False),
    VocabularyItem("clothes", "clothes", "personal", important=False),
    VocabularyItem("water bottle", "water bottle", "personal", important=True),
    # Electronics
    VocabularyItem("mobile phone", "mobile phone", "electronics", important=True),
    VocabularyItem("smartphone", "smartphone", "electronics", important=True),
    VocabularyItem("laptop", "laptop", "electronics", important=True),
    VocabularyItem("computer", "computer", "electronics", important=False),
    VocabularyItem("computer monitor", "monitor", "electronics", important=False),
    VocabularyItem("keyboard", "keyboard", "electronics", important=False),
    VocabularyItem("computer mouse", "mouse", "electronics", important=False),
    VocabularyItem("television", "television", "electronics", important=False),
    VocabularyItem("tv remote", "tv remote", "electronics", important=True),
    VocabularyItem("headphones", "headphones", "electronics", important=False),
    VocabularyItem("earphones", "earphones", "electronics", important=False),
    VocabularyItem("speaker", "speaker", "electronics", important=False),
    VocabularyItem("phone charger", "charger", "electronics", important=False),
    VocabularyItem("charging cable", "charging cable", "electronics", important=False),
    VocabularyItem("power bank", "power bank", "electronics", important=False),
    VocabularyItem("tablet", "tablet", "electronics", important=False),
    VocabularyItem("camera", "camera", "electronics", important=False),
    VocabularyItem("calculator", "calculator", "electronics", important=False),
    # Kitchen Objects
    VocabularyItem("cup", "cup", "kitchen", important=False),
    VocabularyItem("mug", "mug", "kitchen", important=False),
    VocabularyItem("drinking glass", "glass", "kitchen", important=False),
    VocabularyItem("bottle", "bottle", "kitchen", important=True),
    VocabularyItem("plate", "plate", "kitchen", important=False),
    VocabularyItem("bowl", "bowl", "kitchen", important=False),
    VocabularyItem("spoon", "spoon", "kitchen", important=False),
    VocabularyItem("fork", "fork", "kitchen", important=False),
    VocabularyItem("knife", "knife", "kitchen", important=True),
    VocabularyItem("frying pan", "pan", "kitchen", important=False),
    VocabularyItem("cooking pot", "cooking pot", "kitchen", important=False),
    VocabularyItem("kettle", "kettle", "kitchen", important=False),
    VocabularyItem("refrigerator", "refrigerator", "kitchen", important=False),
    VocabularyItem("microwave", "microwave", "kitchen", important=False),
    VocabularyItem("gas stove", "gas stove", "kitchen", important=True),
    VocabularyItem("water jug", "water jug", "kitchen", important=False),
    VocabularyItem("food container", "food container", "kitchen", important=False),
    # Food Items
    VocabularyItem("apple", "apple", "food", important=False),
    VocabularyItem("banana", "banana", "food", important=False),
    VocabularyItem("orange fruit", "orange", "food", important=False),
    VocabularyItem("bread", "bread", "food", important=False),
    VocabularyItem("milk carton", "milk packet", "food", important=False),
    VocabularyItem("tomato", "tomato", "food", important=False),
    VocabularyItem("potato", "potato", "food", important=False),
    VocabularyItem("carrot", "carrot", "food", important=False),
    VocabularyItem("onion", "onion", "food", important=False),
    VocabularyItem("cucumber", "cucumber", "food", important=False),
    VocabularyItem("mango", "mango", "food", important=False),
    # Study & Office
    VocabularyItem("book", "book", "study", important=False),
    VocabularyItem("notebook", "notebook", "study", important=False),
    VocabularyItem("pen", "pen", "study", important=False),
    VocabularyItem("pencil", "pencil", "study", important=False),
    VocabularyItem("eraser", "eraser", "study", important=False),
    VocabularyItem("ruler", "ruler", "study", important=False),
    VocabularyItem("scissors", "scissors", "study", important=True),
    VocabularyItem("stapler", "stapler", "study", important=False),
    VocabularyItem("paper sheet", "paper", "study", important=False),
    VocabularyItem("file folder", "file", "study", important=False),
    VocabularyItem("folder", "folder", "study", important=False),
    VocabularyItem("office bag", "office bag", "study", important=False),
    # Personal Care
    VocabularyItem("bar of soap", "soap", "personal_care", important=False),
    VocabularyItem("shampoo bottle", "shampoo bottle", "personal_care", important=False),
    VocabularyItem("toothbrush", "toothbrush", "personal_care", important=False),
    VocabularyItem("toothpaste tube", "toothpaste", "personal_care", important=False),
    VocabularyItem("hair comb", "comb", "personal_care", important=False),
    VocabularyItem("towel", "towel", "personal_care", important=False),
    VocabularyItem("hand sanitizer bottle", "sanitizer", "personal_care", important=False),
    VocabularyItem("perfume bottle", "perfume bottle", "personal_care", important=False),
    VocabularyItem("lotion bottle", "lotion bottle", "personal_care", important=False),
    # Transportation
    VocabularyItem("car", "car", "transportation", important=True),
    VocabularyItem("motorcycle", "motorcycle", "transportation", important=True),
    VocabularyItem("bicycle", "bicycle", "transportation", important=True),
    VocabularyItem("bus", "bus", "transportation", important=True),
    VocabularyItem("truck", "truck", "transportation", important=True),
    VocabularyItem("helmet", "helmet", "transportation", important=False),
    VocabularyItem("scooter", "scooter", "transportation", important=True),
    # Environment
    VocabularyItem("stairs", "stairs", "environment", important=True),
    VocabularyItem("road sign", "road sign", "environment", important=True),
    VocabularyItem("traffic light", "traffic light", "environment", important=True),
    VocabularyItem("street signboard", "street signboard", "environment", important=True),
    VocabularyItem("parking sign", "parking sign", "environment", important=True),
    VocabularyItem("door handle", "door handle", "environment", important=False),
    # Healthcare Items
    VocabularyItem("medicine box", "medicine box", "healthcare", important=True),
    VocabularyItem("medicine bottle", "medicine bottle", "healthcare", important=True),
    VocabularyItem("first aid kit", "first aid kit", "healthcare", important=True),
    VocabularyItem("thermometer", "thermometer", "healthcare", important=True),
    VocabularyItem("medical kit", "medical kit", "healthcare", important=True),
)

ITEM_BY_LABEL: Dict[str, VocabularyItem] = {item.label: item for item in EVERYDAY_ITEMS}
ITEM_BY_PROMPT: Dict[str, VocabularyItem] = {item.prompt: item for item in EVERYDAY_ITEMS}

# Normalize standard COCO class names into matching everyday display names & categories.
COCO_ALIAS_MAP: Dict[str, Tuple[str, str]] = {
    "person": ("person", "people"),
    "bicycle": ("bicycle", "transportation"),
    "car": ("car", "transportation"),
    "motorcycle": ("motorcycle", "transportation"),
    "bus": ("bus", "transportation"),
    "truck": ("truck", "transportation"),
    "traffic light": ("traffic light", "environment"),
    "stop sign": ("road sign", "environment"),
    "parking meter": ("parking sign", "environment"),
    "bench": ("chair", "home"),
    "backpack": ("backpack", "personal"),
    "umbrella": ("umbrella", "personal"),
    "handbag": ("handbag", "personal"),
    "suitcase": ("office bag", "study"),
    "bottle": ("bottle", "kitchen"),
    "wine glass": ("glass", "kitchen"),
    "cup": ("cup", "kitchen"),
    "fork": ("fork", "kitchen"),
    "knife": ("knife", "kitchen"),
    "spoon": ("spoon", "kitchen"),
    "bowl": ("bowl", "kitchen"),
    "banana": ("banana", "food"),
    "apple": ("apple", "food"),
    "orange": ("orange", "food"),
    "carrot": ("carrot", "food"),
    "chair": ("chair", "home"),
    "couch": ("sofa", "home"),
    "bed": ("bed", "home"),
    "dining table": ("table", "home"),
    "tv": ("television", "electronics"),
    "laptop": ("laptop", "electronics"),
    "mouse": ("mouse", "electronics"),
    "remote": ("tv remote", "electronics"),
    "keyboard": ("keyboard", "electronics"),
    "cell phone": ("mobile phone", "electronics"),
    "microwave": ("microwave", "kitchen"),
    "oven": ("gas stove", "kitchen"),
    "refrigerator": ("refrigerator", "kitchen"),
    "book": ("book", "study"),
    "clock": ("clock", "home"),
    "scissors": ("scissors", "study"),
    "toothbrush": ("toothbrush", "personal_care"),
}

# Clean non-redundant mode lists so visually ambiguous duplicates (e.g. cup vs mug)
# do not double-trigger unnecessarily while covering all requested items per mode.
MODE_DEFINITIONS: Dict[str, Dict[str, object]] = {
    "everyday": {
        "id": "everyday",
        "name": "Everyday Mode",
        "description": "Common household, electronics, personal belongings, kitchen, and surroundings.",
        "labels": [
            "person", "chair", "table", "sofa", "bed", "door", "window", "clock",
            "dustbin", "lamp", "pillow", "keys", "wallet", "handbag", "backpack",
            "spectacles", "wristwatch", "umbrella", "shoes", "water bottle",
            "mobile phone", "laptop", "monitor", "keyboard", "mouse", "television",
            "tv remote", "headphones", "earphones", "speaker", "charger",
            "cup", "plate", "bowl", "spoon", "fork", "knife", "bottle",
            "refrigerator", "microwave", "apple", "banana", "orange", "bread",
            "book", "notebook", "pen", "scissors", "calculator", "car",
            "motorcycle", "bicycle", "bus", "stairs", "traffic light",
            "road sign", "medicine bottle", "first aid kit", "toothbrush", "towel",
            "cat", "dog",
        ],
    },
    "home": {
        "id": "home",
        "name": "Home Mode",
        "description": "Furniture, fixtures, appliances, and household items.",
        "labels": [
            "person", "chair", "table", "sofa", "bed", "door", "window", "fan",
            "clock", "dustbin", "cabinet", "shelf", "mirror", "lamp", "pillow",
            "blanket", "television", "tv remote", "door handle", "shoes", "clothes",
        ],
    },
    "study": {
        "id": "study",
        "name": "Study Mode",
        "description": "Books, notebooks, stationery, laptops, and office objects.",
        "labels": [
            "person", "book", "notebook", "pen", "pencil", "eraser", "ruler",
            "scissors", "stapler", "paper", "file", "folder", "office bag",
            "calculator", "id card", "laptop", "computer", "monitor", "keyboard",
            "mouse", "tablet", "lamp", "chair", "table",
            "spectacles", "water bottle",
        ],
    },
    "kitchen": {
        "id": "kitchen",
        "name": "Kitchen Mode",
        "description": "Food items, utensils, drinkware, containers, and appliances.",
        "labels": [
            "cup", "mug", "glass", "bottle", "water bottle", "plate", "bowl",
            "spoon", "fork", "knife", "pan", "cooking pot", "kettle",
            "refrigerator", "microwave", "gas stove", "water jug", "food container",
            "apple", "banana", "orange", "bread", "milk packet", "tomato",
            "potato", "carrot", "onion", "cucumber", "mango",
        ],
    },
    "personal": {
        "id": "personal",
        "name": "Personal Belongings Mode",
        "description": "Keys, wallet, phone, bags, eyewear, watch, and daily essentials.",
        "labels": [
            "keys", "wallet", "purse", "handbag", "backpack", "spectacles",
            "sunglasses", "wristwatch", "id card", "umbrella", "shoes",
            "slippers", "clothes", "water bottle", "mobile phone", "headphones",
            "earphones", "charger", "charging cable", "power bank",
            "soap", "shampoo bottle", "toothbrush", "toothpaste", "comb",
            "towel", "sanitizer", "perfume bottle", "lotion bottle",
        ],
    },
    "travel": {
        "id": "travel",
        "name": "Travel Mode",
        "description": "Vehicles, traffic signs, signboards, stairs, luggage, and transit cues.",
        "labels": [
            "person", "car", "motorcycle", "bicycle", "bus", "truck", "helmet",
            "scooter", "door", "stairs", "road sign", "traffic light",
            "street signboard", "parking sign", "door handle", "backpack",
            "handbag", "umbrella", "mobile phone", "water bottle", "id card",
        ],
    },
    "healthcare": {
        "id": "healthcare",
        "name": "Healthcare Mode",
        "description": "Medicine packages, bottles, first aid supplies, and hygiene items.",
        "labels": [
            "medicine box", "medicine bottle", "first aid kit", "thermometer",
            "medical kit", "water bottle", "glass", "sanitizer", "soap",
            "towel", "spectacles", "mobile phone", "person",
        ],
    },
    "custom": {
        "id": "custom",
        "name": "Custom Search Mode",
        "description": "Search for any user-specified object name(s) using open-vocabulary detection.",
        "labels": [],
    },
}

DEFAULT_MODE = "everyday"
IMPORTANT_LABELS = frozenset(item.label for item in EVERYDAY_ITEMS if item.important)

# Known limitations of zero-shot CLIP + YOLO-World v2 on small/thin/text-heavy items.
DETECTION_LIMITATIONS: Dict[str, List[str]] = {
    "high_confidence_everyday": [
        "person", "chair", "table", "sofa", "bed", "laptop", "mobile phone",
        "bottle", "water bottle", "cup", "mug", "bowl", "plate", "book",
        "backpack", "handbag", "car", "bus", "motorcycle", "bicycle", "truck",
        "traffic light", "tv", "keyboard", "mouse", "clock", "scissors",
        "apple", "banana", "orange", "umbrella", "refrigerator", "microwave",
    ],
    "moderate_zero_shot": [
        "wallet", "keys", "spectacles", "sunglasses", "wristwatch", "headphones",
        "tv remote", "shoes", "slippers", "pillow", "blanket", "lamp",
        "fork", "spoon", "knife", "kettle", "pan", "notebook", "pen", "towel",
        "helmet", "scooter", "stairs", "road sign",
    ],
    "challenging_small_or_fine_grained": [
        "earphones", "charging cable", "charger", "power bank", "id card",
        "eraser", "ruler", "stapler", "milk packet", "medicine box",
        "medicine bottle", "first aid kit", "thermometer", "sanitizer",
        "comb", "door handle", "parking sign",
    ],
}


def resolve_mode_items(
    mode: str = DEFAULT_MODE,
    custom_queries: Optional[List[str]] = None,
) -> Tuple[str, List[VocabularyItem]]:
    """Return canonical mode id and active VocabularyItem list."""
    normalized_mode = (mode or DEFAULT_MODE).strip().lower()
    if normalized_mode not in MODE_DEFINITIONS:
        normalized_mode = DEFAULT_MODE

    if normalized_mode == "custom":
        cleaned = [q.strip().lower() for q in (custom_queries or []) if q and q.strip()]
        if not cleaned:
            return "custom", []
        items: List[VocabularyItem] = []
        seen = set()
        for q in cleaned[:20]:
            if q in seen:
                continue
            seen.add(q)
            known = ITEM_BY_LABEL.get(q)
            if known is not None:
                items.append(known)
            else:
                items.append(VocabularyItem(prompt=q, label=q, category="custom", important=True))
        return "custom", items

    labels = MODE_DEFINITIONS[normalized_mode]["labels"]
    items = []
    seen_labels = set()
    for lbl in labels:  # type: ignore[attr-defined]
        if lbl in seen_labels:
            continue
        item = ITEM_BY_LABEL.get(lbl)
        if item is not None:
            items.append(item)
            seen_labels.add(lbl)
    return normalized_mode, items


def classify_label(label: str) -> str:
    """Resolve a label to one of the standard everyday categories."""
    low = (label or "").strip().lower()
    if low in ITEM_BY_LABEL:
        return ITEM_BY_LABEL[low].category
    if low in COCO_ALIAS_MAP:
        return COCO_ALIAS_MAP[low][1]
    return "custom"


def normalize_coco_label(coco_label: str) -> Tuple[str, str]:
    """Map raw COCO label to (display_label, category)."""
    low = (coco_label or "").strip().lower()
    if low in COCO_ALIAS_MAP:
        return COCO_ALIAS_MAP[low]
    if low in ITEM_BY_LABEL:
        return low, ITEM_BY_LABEL[low].category
    return low, "environment"


def is_important_label(label: str) -> bool:
    low = (label or "").strip().lower()
    return low in IMPORTANT_LABELS or low in {"cell phone", "stop sign"}


def get_modes_metadata() -> List[Dict[str, object]]:
    """Return frontend-friendly metadata for all 8 selectable object detection modes."""
    result: List[Dict[str, object]] = []
    for mode_id, info in MODE_DEFINITIONS.items():
        labels = list(info["labels"])  # type: ignore[arg-type]
        result.append(
            {
                "id": mode_id,
                "name": info["name"],
                "description": info["description"],
                "object_count": len(labels),
                "sample_objects": labels[:10],
                "all_objects": labels,
            }
        )
    return result


COCO_NORMALIZED_LABELS = frozenset(label for label, _ in COCO_ALIAS_MAP.values()) | frozenset(COCO_ALIAS_MAP.keys())

FIND_SYNONYM_MAP: Dict[str, Tuple[str, List[str]]] = {
    "phone": ("mobile phone", ["mobile phone"]),
    "cell phone": ("mobile phone", ["mobile phone"]),
    "cellphone": ("mobile phone", ["mobile phone"]),
    "smartphone": ("mobile phone", ["mobile phone"]),
    "mobile": ("mobile phone", ["mobile phone"]),
    "water bottle": ("water bottle", ["water bottle", "bottle"]),
    "bottle": ("bottle", ["bottle", "water bottle"]),
    "glasses": ("spectacles", ["spectacles", "eyeglasses", "sunglasses"]),
    "eyeglasses": ("spectacles", ["spectacles", "eyeglasses"]),
    "specs": ("spectacles", ["spectacles"]),
    "spectacles": ("spectacles", ["spectacles"]),
    "watch": ("wristwatch", ["wristwatch"]),
    "wristwatch": ("wristwatch", ["wristwatch"]),
    "remote": ("tv remote", ["tv remote"]),
    "tv remote": ("tv remote", ["tv remote"]),
    "remote control": ("tv remote", ["tv remote"]),
    "bag": ("backpack", ["backpack", "handbag", "office bag", "purse"]),
    "handbag": ("handbag", ["handbag", "purse", "backpack"]),
    "backpack": ("backpack", ["backpack", "office bag"]),
    "keys": ("keys", ["keys"]),
    "key": ("keys", ["keys"]),
    "wallet": ("wallet", ["wallet"]),
    "earphones": ("earphones", ["earphones", "headphones"]),
    "earphone": ("earphones", ["earphones", "headphones"]),
    "earbuds": ("earphones", ["earphones", "headphones"]),
    "airpods": ("earphones", ["earphones", "headphones"]),
    "headphones": ("headphones", ["headphones"]),
    "headphone": ("headphones", ["headphones"]),
    "shoe": ("shoes", ["shoes"]),
    "shoes": ("shoes", ["shoes"]),
    "tv": ("television", ["television"]),
    "telly": ("television", ["television"]),
    "desk": ("table", ["table"]),
    "couch": ("sofa", ["sofa"]),
    "trash can": ("dustbin", ["dustbin"]),
    "trash": ("dustbin", ["dustbin"]),
}

_FIND_PREFIX_RE = re.compile(
    r"^(?:hey\s+navi(?:vision)?|ok\s+navi(?:vision)?|navi(?:vision)?|hi\s+navi)\b[\s,:-]*",
    re.IGNORECASE,
)
_FIND_ACTION_RE = re.compile(
    r"^(?:can\s+you|could\s+you|please|would\s+you)?\s*"
    r"(?:where\s+did\s+i\s+(?:last\s+)?(?:see|leave|put)|where\s+(?:is|are|was|were)|"
    r"have\s+you\s+seen|look\s+for|search\s+for|find\s+out|locate|find|check\s+for|show\s+me|spot)\b\s*",
    re.IGNORECASE,
)
_FIND_DETERMINER_RE = re.compile(r"^(?:for\s+)?(?:my|the|a|an|any|some)\b\s*", re.IGNORECASE)
_FIND_SUFFIX_RE = re.compile(
    r"\s*(?:right\s+now|around\s+here|in\s+front\s+of\s+me|in\s+the\s+room|around\s+me|please|[?.!])+$",
    re.IGNORECASE,
)


def parse_find_command(command: str) -> Dict[str, Any]:
    """
    Extract search intent ('live' vs 'memory'), target object label, category,
    candidate detection queries, and model support info from natural voice/text queries.
    """
    raw = (command or "").strip()
    low = raw.lower()

    is_memory_intent = any(
        phrase in low
        for phrase in (
            "last see",
            "last saw",
            "last seen",
            "did i leave",
            "did i put",
            "have you seen",
            "was my",
            "left my",
            "memory",
            "remember",
        )
    )
    method = "memory" if is_memory_intent else "live"

    cleaned = raw
    for _ in range(3):
        cleaned = _FIND_PREFIX_RE.sub("", cleaned).strip()
        cleaned = _FIND_ACTION_RE.sub("", cleaned).strip()
        cleaned = _FIND_DETERMINER_RE.sub("", cleaned).strip()
    cleaned = _FIND_SUFFIX_RE.sub("", cleaned).strip(" .,!?\"'")
    phrase = re.sub(r"\s+", " ", cleaned.lower()).strip()

    if not phrase:
        return {
            "raw_command": raw,
            "method": method,
            "target_object": "",
            "display_name": "",
            "category": "custom",
            "search_queries": [],
            "coco_supported": False,
            "known_everyday": False,
        }

    # Direct synonym or known everyday label match
    if phrase in FIND_SYNONYM_MAP:
        canonical, queries = FIND_SYNONYM_MAP[phrase]
        cat = classify_label(canonical)
        coco_ok = any(q in COCO_NORMALIZED_LABELS or normalize_coco_label(q)[0] in COCO_NORMALIZED_LABELS for q in queries)
        return {
            "raw_command": raw,
            "method": method,
            "target_object": canonical,
            "display_name": phrase if phrase in {"glasses", "phone", "watch", "bag", "remote"} else canonical,
            "category": cat,
            "search_queries": queries,
            "coco_supported": coco_ok,
            "known_everyday": canonical in ITEM_BY_LABEL,
        }

    if phrase in ITEM_BY_LABEL:
        item = ITEM_BY_LABEL[phrase]
        coco_ok = phrase in COCO_NORMALIZED_LABELS
        return {
            "raw_command": raw,
            "method": method,
            "target_object": item.label,
            "display_name": item.label,
            "category": item.category,
            "search_queries": [item.label],
            "coco_supported": coco_ok,
            "known_everyday": True,
        }

    # Substring match against known synonym keys (e.g. "black wallet" -> matches "wallet" + keeps "black wallet")
    matched_synonyms = [k for k in sorted(FIND_SYNONYM_MAP, key=len, reverse=True) if re.search(rf"\b{re.escape(k)}\b", phrase)]
    if matched_synonyms:
        canonical, base_queries = FIND_SYNONYM_MAP[matched_synonyms[0]]
        queries = [phrase] + [q for q in base_queries if q != phrase]
        coco_ok = any(q in COCO_NORMALIZED_LABELS for q in queries)
        return {
            "raw_command": raw,
            "method": method,
            "target_object": canonical,
            "display_name": phrase,
            "category": classify_label(canonical),
            "search_queries": queries[:4],
            "coco_supported": coco_ok,
            "known_everyday": True,
        }

    coco_ok = phrase in COCO_NORMALIZED_LABELS
    return {
        "raw_command": raw,
        "method": method,
        "target_object": phrase,
        "display_name": phrase,
        "category": classify_label(phrase),
        "search_queries": [phrase],
        "coco_supported": coco_ok,
        "known_everyday": phrase in ITEM_BY_LABEL,
    }
