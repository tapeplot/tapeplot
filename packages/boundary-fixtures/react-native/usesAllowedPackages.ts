// Must pass lint: the app's side may import React, React Native, the core, and types from the canvas renderer.
import { parseTradeStory } from '@tapeplot/core';
import type { ChartTheme } from '@tapeplot/web';
import { useState } from 'react';
import { View } from 'react-native';

export const allowed = [parseTradeStory, useState, View];
export type Allowed = ChartTheme;
