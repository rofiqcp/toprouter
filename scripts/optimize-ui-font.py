#!/usr/bin/env python3
"""Preserve all icons and FILL; pin unused variation axes to the UI's CSS values."""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
root=Path(__file__).resolve().parents[1]
source=root/'node_modules/material-symbols/material-symbols-outlined.woff2'
font=TTFont(source)
font=instantiateVariableFont(font,{'GRAD':0,'opsz':24,'wght':400},inplace=True)
font.save(root/'src/app/fonts/material-symbols-ui.woff2')
