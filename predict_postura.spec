# -*- mode: python ; coding: utf-8 -*-


a = Analysis(
    ['C:\\Users\\valer\\OneDrive\\Desktop\\postura-app\\predict_postura.py'],
    pathex=[],
    binaries=[('C:\\Users\\valer\\OneDrive\\Desktop\\postura-app\\.venv\\Lib\\site-packages\\xgboost\\lib\\xgboost.dll', 'xgboost\\lib')],
    datas=[('C:\\Users\\valer\\OneDrive\\Desktop\\postura-app\\.venv\\Lib\\site-packages\\xgboost\\VERSION', 'xgboost')],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='predict_postura',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
