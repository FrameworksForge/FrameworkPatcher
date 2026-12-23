"""FrameworkPatcher patch logic, ported from scripts/patcher_a16.sh to run in Pyodide.

Each patch function takes smali text and returns (new_text, status) where status is:
  0 = patched (or nothing to change), 3 = pattern/method not found, 4 = file missing
"""

import re

# ---------------------------------------------------------------- helpers


def insert_line_before_all(text, pattern, new_line):
    lines = text.splitlines()
    matched = False
    changed = False
    i = 0
    while i < len(lines):
        line = lines[i]
        if pattern in line:
            matched = True
            indent = re.match(r"\s*", line).group(0)
            candidate = f"{indent}{new_line}"
            if i > 0 and lines[i - 1].strip() == new_line.strip():
                i += 1
                continue
            lines.insert(i, candidate)
            changed = True
            i += 2
        else:
            i += 1
    if not matched:
        return text, 3
    if not changed:
        return text, 0
    return "\n".join(lines) + "\n", 0


def insert_const_before_condition_near_string(text, search_string, condition_prefix, register, value):
    lines = text.splitlines()
    matched = False
    changed = False
    for idx, line in enumerate(lines):
        if search_string in line:
            matched = True
            start = max(0, idx - 20)
            for j in range(idx - 1, start - 1, -1):
                stripped = lines[j].strip()
                if stripped.startswith(condition_prefix):
                    indent = re.match(r"\s*", lines[j]).group(0)
                    insert_line = f"{indent}const/4 {register}, 0x{value}"
                    if j == 0 or lines[j - 1].strip() != f"const/4 {register}, 0x{value}":
                        lines.insert(j, insert_line)
                        changed = True
                    break
    if not matched:
        return text, 3
    if not changed:
        return text, 0
    return "\n".join(lines) + "\n", 0


def replace_move_result_after_invoke(text, invoke_pattern, replacement):
    lines = text.splitlines()
    matched = False
    changed = False
    i = 0
    while i < len(lines):
        line = lines[i]
        if invoke_pattern in line:
            matched = True
            for j in range(i + 1, min(i + 6, len(lines))):
                target = lines[j].strip()
                if target.startswith("move-result"):
                    indent = re.match(r"\s*", lines[j]).group(0)
                    desired = f"{indent}{replacement}"
                    if target == replacement:
                        break
                    if lines[j].strip() == replacement:
                        break
                    lines[j] = desired
                    changed = True
                    break
            i += 1
        else:
            i += 1
    if not matched:
        return text, 3
    if not changed:
        return text, 0
    return "\n".join(lines) + "\n", 0


def force_methods_return_const(text, method_substring, ret_val):
    lines = text.splitlines()
    found = 0
    modified = 0
    const_line = f"const/4 v0, 0x{ret_val}"

    i = 0
    while i < len(lines):
        stripped = lines[i].lstrip()
        if stripped.startswith(".method") and method_substring in stripped:
            if ")V" in stripped:
                i += 1
                continue
            found += 1
            j = i + 1
            while j < len(lines) and not lines[j].lstrip().startswith(".end method"):
                j += 1
            if j >= len(lines):
                break
            body = lines[i : j + 1]
            already = (
                len(body) >= 4
                and body[1].strip() == ".registers 8"
                and body[2].strip() == const_line
                and body[3].strip().startswith("return")
            )
            if already:
                i = j + 1
                continue
            stub = [lines[i], "    .registers 8", f"    {const_line}", "    return v0", ".end method"]
            lines[i : j + 1] = stub
            modified += 1
            i += len(stub)
        else:
            i += 1

    if found == 0:
        return text, 3
    if not modified:
        return text, 0
    return "\n".join(lines) + "\n", 0


# ---------------------------------------------------------------- patch table
# Ported from apply_framework_signature_patches() in scripts/patcher_a16.sh.

FRAMEWORK_SIGNATURE_PATCHES = [
    ("android/content/pm/PackageParser.smali", insert_line_before_all,
     ("ApkSignatureVerifier;->unsafeGetCertsWithoutVerification", "const/4 v1, 0x1")),
    ("android/content/pm/PackageParser.smali", insert_const_before_condition_near_string,
     ("<manifest> specifies bad sharedUserId name", "if-nez v14, :", "v14", "1")),
    ("android/content/pm/PackageParser$PackageParserException.smali", insert_line_before_all,
     ("iput p1, p0, Landroid/content/pm/PackageParser$PackageParserException;->error:I", "const/4 p1, 0x0")),
    ("android/content/pm/PackageParser$SigningDetails.smali", force_methods_return_const,
     ("checkCapability", "1")),
    ("android/content/pm/SigningDetails.smali", force_methods_return_const,
     ("checkCapability", "1")),
    ("android/content/pm/SigningDetails.smali", force_methods_return_const,
     ("checkCapabilityRecover", "1")),
    ("android/content/pm/SigningDetails.smali", force_methods_return_const,
     ("hasAncestorOrSelf", "1")),
    ("android/util/apk/ApkSignatureSchemeV2Verifier.smali", replace_move_result_after_invoke,
     ("invoke-static {v8, v4}, Ljava/security/MessageDigest;->isEqual([B[B)Z", "const/4 v0, 0x1")),
    ("android/util/apk/ApkSignatureSchemeV3Verifier.smali", replace_move_result_after_invoke,
     ("invoke-static {v9, v3}, Ljava/security/MessageDigest;->isEqual([B[B)Z", "const/4 v0, 0x1")),
    ("android/util/apk/ApkSignatureVerifier.smali", force_methods_return_const,
     ("getMinimumSignatureSchemeVersionForTargetSdk", "0")),
    ("android/util/apk/ApkSignatureVerifier.smali", insert_line_before_all,
     ("ApkSignatureVerifier;->verifyV1Signature", "const p3, 0x0")),
    ("android/util/apk/ApkSigningBlockUtils.smali", replace_move_result_after_invoke,
     ("invoke-static {v5, v6}, Ljava/security/MessageDigest;->isEqual([B[B)Z", "const/4 v7, 0x1")),
    ("android/util/jar/StrictJarVerifier.smali", force_methods_return_const,
     ("verifyMessageDigest", "1")),
]

FEATURES = {
    "disable_signature_verification": FRAMEWORK_SIGNATURE_PATCHES,
}


def class_path(smali):
    m = re.search(r"^\.class[^\n]* L([^;\n]+);", smali, re.M)
    return m.group(1) + ".smali" if m else None


def targets():
    """Class paths touched by the enabled patch table (used to skip untouched dex files)."""
    return sorted({path for patches in FEATURES.values() for path, _, _ in patches})


def apply(sources, features):
    """Patch one dex worth of smali sources.

    Returns {'sources': [...], 'results': [[path, patch_name, status], ...]}
    with status 0 = patched, 3 = pattern not found, 4 = class not in this dex.
    """
    out = list(sources)
    results = []
    for feature in features:
        patches = FEATURES.get(feature)
        if patches is None:
            results.append([f"feature:{feature}", "not_ported", 4])
            continue
        index = {}
        for i, s in enumerate(out):
            p = class_path(s)
            if p and p not in index:
                index[p] = i
        seen = set()
        for path, fn, args in patches:
            key = (path, fn.__name__, args)
            if key in seen:
                continue
            seen.add(key)
            i = index.get(path)
            if i is None:
                results.append([path, f"{fn.__name__}({args[0]})", 4])
                continue
            new_text, status = fn(out[i], *args)
            out[i] = new_text
            results.append([path, f"{fn.__name__}({args[0]})", status])
    return {"sources": out, "results": results}
