// Must pass lint: the React bindings may import React, React DOM and the two Tapeplot packages below them.
import { buildScene } from '@tapeplot/core';
import { createCanvasViewport } from '@tapeplot/web';
import { useState } from 'react';
import { createPortal } from 'react-dom';

export const allowed = [buildScene, createCanvasViewport, useState, createPortal];
