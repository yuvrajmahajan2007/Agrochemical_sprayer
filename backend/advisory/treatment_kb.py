"""Dual-Tank Chemical Knowledge Base for SprayBot Closed-Loop Actuator Selection.

Maps every supported Cotton and Sorghum condition to:
  - TANK_A: Fungicide / Bactericide (fungal, bacterial, & foliar recovery sprays)
  - TANK_B: Insecticide / Vector Control (sucking pests & viral vector suppression)
  - NONE:   Standby (healthy or rejected frames)
"""

from typing import Dict

TANK_A_DISEASES = {
    "bacterial_blight",
    "rust",
    "anthracnose_and_red_rot",
    "cereal_grain_molds",
    "covered_kernel_smut",
    "head_smut",
    "loose_smut",
    "powdery_mildew",
    "target_spot",
    "leaf_redding",
    "leaf_variegation",
    "herbicide_growth_damage",
}

TANK_B_DISEASES = {
    "curl_virus",
    "leaf_hopper_jassids",
    "aphids",
    "army_worm",
}

_TANK_META: Dict[str, Dict[str, str]] = {
    "TANK_A": {
        "tank_id": "TANK_A",
        "tank_label": "Tank A: Fungicide / Bactericide",
        "chemical_type": "Fungicide / Bactericide",
    },
    "TANK_B": {
        "tank_id": "TANK_B",
        "tank_label": "Tank B: Insecticide / Vector Control",
        "chemical_type": "Insecticide / Vector Control",
    },
    "NONE": {
        "tank_id": "NONE",
        "tank_label": "Standby (No Chemical)",
        "chemical_type": "None",
    },
}


def get_tank_assignment(disease_name: str, spray_decision: str = "ON") -> Dict[str, str]:
    """Return dual-tank routing metadata for the diagnosed disease and spray decision."""
    if spray_decision != "ON" or not disease_name:
        return dict(_TANK_META["NONE"])

    key = disease_name.strip().lower().replace(" ", "_").replace("-", "_")
    if "healthy" in key or key in ("none", "unknown"):
        return dict(_TANK_META["NONE"])

    if key in TANK_B_DISEASES:
        return dict(_TANK_META["TANK_B"])

    return dict(_TANK_META["TANK_A"])
