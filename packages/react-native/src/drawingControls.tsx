import type { Drawing, DrawingChanges, DrawingTool } from '@tapeplot/core';
import {
    DRAWING_ANCHOR_COUNTS,
    DRAWING_COLOR_LABELS,
    DRAWING_COLOR_NAMES,
    DRAWING_DASHES,
    DRAWING_DASH_NAMES,
    DRAWING_TOOLS,
    DRAWING_TOOL_NAMES,
    DRAWING_WIDTHS,
    MAX_DRAWING_TEXT,
    drawingChoices,
    drawingHex,
    drawingSwitches,
    hasLevels,
    isTextDrawing,
    levelToggled,
    promptText,
    ratioText
} from '@tapeplot/core/internal';
import type { ChartTheme } from '@tapeplot/web';
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { ControlButton, ControlText, TOUCH_TARGET } from './controls';
import { useChartTheme, type ThemeChoice } from './look';
import type { ChartReport } from './protocol';
import type { TapeplotSession } from './session';
import { useTapeplotSnapshot } from './useSession';

/** The props of `DrawingToolbar`. */
export interface DrawingToolbarProps {
    session: TapeplotSession;
    theme?: ThemeChoice;
    /** The tools offered, in order; every tool when absent. */
    tools?: readonly DrawingTool[];
}

/**
 * A row of controls for drawing on the chart: the tool sheet, undo and redo, and what can be done with the selected drawing. While a tool
 * is armed the row says how to place its next point, and finishes a polyline. It also asks for the text of a callout or a text note when
 * the chart wants one. In a `ScrollView`, give that `keyboardShouldPersistTaps="handled"`, or the first tap on the buttons under the text
 * only puts the keyboard away.
 */
export function DrawingToolbar({ session, theme: choice, tools }: DrawingToolbarProps): ReactNode {
    const theme = useChartTheme(choice);
    const [sheet, setSheet] = useState<'tools' | 'style' | null>(null);
    const { chart, textEdit } = useTapeplotSnapshot(session);
    const selected = selectedDrawing(chart);
    const close = (): void => setSheet(null);
    const button = (label: string, disabled: boolean, onPress: () => void): ReactNode => (
        <ControlButton label={label} theme={theme} disabled={disabled} onPress={onPress}>
            <ControlText color={theme.text}>{label}</ControlText>
        </ControlButton>
    );
    const undo = button('Undo', !chart?.canUndo, () => session.watch(session.dispatch({ type: 'undo' })));
    return (
        <View style={{ backgroundColor: theme.bg, paddingHorizontal: 6 }}>
            {chart?.tool ? (
                <PlacementRow session={session} theme={theme} tool={chart.tool} placed={chart.placed} undo={undo} />
            ) : (
                // One line at any width, so that the chart beside it keeps its size as the buttons change.
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
                    {button('Draw', chart === null, () => setSheet('tools'))}
                    {undo}
                    {button('Redo', !chart?.canRedo, () => session.watch(session.dispatch({ type: 'redo' })))}
                    {selected && isTextDrawing(selected) ? button('Edit text', false, () => session.watch(session.editText())) : null}
                    {selected ? button('Style', false, () => setSheet('style')) : null}
                    {selected ? button('Copy', false, () => session.watch(session.duplicateSelection())) : null}
                    {selected ? button('Delete', false, () => session.watch(session.removeSelection())) : null}
                </ScrollView>
            )}
            <DrawingSheet session={session} theme={theme} visible={sheet === 'tools'} onClose={close} {...(tools ? { tools } : {})} />
            <DrawingStyleSheet session={session} theme={theme} visible={sheet === 'style'} onClose={close} />
            {textEdit ? (
                <TextPrompt
                    session={session}
                    theme={theme}
                    text={textEdit.text}
                    label={`${DRAWING_TOOL_NAMES[selected?.tool ?? 'callout']} text`}
                />
            ) : null}
        </View>
    );
}

/** The selected drawing as the page last reported it; null with none selected. */
const selectedDrawing = (chart: ChartReport | null): Drawing | null =>
    chart?.state.drawings?.drawings.find(({ id }) => id === chart.selection) ?? null;

/** The row while a tool is armed: the tool, which a press puts down, what to touch next, and the end of a polyline. */
function PlacementRow(props: {
    session: TapeplotSession;
    theme: ChartTheme;
    tool: DrawingTool;
    placed: number;
    undo: ReactNode;
}): ReactNode {
    const { session, theme, tool, placed, undo } = props;
    const prompt = promptText(tool, placed);
    useEffect(() => AccessibilityInfo.announceForAccessibility(prompt), [prompt]);
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <ControlButton
                label={`Drawing: ${DRAWING_TOOL_NAMES[tool]}. Stop`}
                theme={theme}
                selected
                onPress={() => session.watch(session.dispatch({ type: 'armTool', tool: null }))}
            >
                <ControlText color={theme.accent}>✕</ControlText>
            </ControlButton>
            <Text numberOfLines={2} style={{ flex: 1, color: theme.text, fontSize: 13, lineHeight: 17 }}>
                {prompt}
            </Text>
            {tool === 'polyline' && placed > 0 ? (
                <ControlButton
                    label="Finish"
                    theme={theme}
                    primary
                    disabled={placed < DRAWING_ANCHOR_COUNTS.polyline}
                    onPress={() => session.watch(session.finishPolyline())}
                >
                    <ControlText color={theme.onAccent}>Finish</ControlText>
                </ControlButton>
            ) : (
                undo
            )}
        </View>
    );
}

/** The props of `DrawingSheet`. */
export interface DrawingSheetProps extends DrawingToolbarProps {
    visible: boolean;
    /** Called when a tool is chosen, and when the sheet is put away without. */
    onClose: () => void;
}

/** A sheet of the drawing tools, from the bottom of the screen: choosing one arms it for the next touches of the chart. */
export function DrawingSheet({ session, theme: choice, tools = DRAWING_TOOLS, visible, onClose }: DrawingSheetProps): ReactNode {
    const theme = useChartTheme(choice);
    const { chart } = useTapeplotSnapshot(session);
    const { magnet = false, keepDrawing = false } = chart?.switches ?? {};
    const arm = (tool: DrawingTool): void => {
        onClose();
        session.watch(session.dispatch({ type: 'armTool', tool }));
    };
    return (
        <BottomSheet title="Drawing tools" visible={visible} theme={theme} onClose={onClose}>
            <ScrollView contentContainerStyle={{ ...WRAPPED, paddingVertical: 8 }}>
                {tools.map((tool) => (
                    <Choice
                        key={tool}
                        label={DRAWING_TOOL_NAMES[tool]}
                        role="button"
                        selected={chart?.tool === tool}
                        theme={theme}
                        onPress={() => arm(tool)}
                    />
                ))}
            </ScrollView>
            <View style={WRAPPED}>
                <Choice
                    label="Snap to bars"
                    role="switch"
                    selected={magnet}
                    theme={theme}
                    onPress={() => session.watch(session.setDrawingSwitches({ magnet: !magnet }))}
                />
                <Choice
                    label="Keep drawing"
                    role="switch"
                    selected={keepDrawing}
                    theme={theme}
                    onPress={() => session.watch(session.setDrawingSwitches({ keepDrawing: !keepDrawing }))}
                />
            </View>
        </BottomSheet>
    );
}

/** The props of `DrawingStyleSheet`. */
export interface DrawingStyleSheetProps {
    session: TapeplotSession;
    theme?: ThemeChoice;
    visible: boolean;
    /** Called when the sheet is put away. */
    onClose: () => void;
}

/**
 * A sheet of the selected drawing's look: its color, its lines, the options its tool has, and its lock, as the toolbar of the web chart has
 * them. Each choice is one step of undo. Without a selected drawing it shows nothing.
 */
export function DrawingStyleSheet({ session, theme: choice, visible, onClose }: DrawingStyleSheetProps): ReactNode {
    const theme = useChartTheme(choice);
    const drawing = selectedDrawing(useTapeplotSnapshot(session).chart);
    if (!drawing) return null;
    const update = (changes: DrawingChanges): void =>
        session.watch(session.dispatch({ type: 'drawings', command: { type: 'update', id: drawing.id, changes } }));
    const pick = (label: string, selected: boolean, changes: DrawingChanges, words = label): ReactNode => (
        <Choice key={label} label={label} words={words} role="button" selected={selected} theme={theme} onPress={() => update(changes)} />
    );
    const { style } = drawing;
    const choices = drawingChoices(drawing);
    return (
        <BottomSheet title={`${DRAWING_TOOL_NAMES[drawing.tool]} style`} visible={visible} theme={theme} onClose={onClose}>
            <ScrollView contentContainerStyle={{ gap: 12, paddingVertical: 8 }}>
                <Group name="Color" theme={theme}>
                    {DRAWING_COLOR_NAMES.map((name) => (
                        <Choice
                            key={name}
                            label={DRAWING_COLOR_LABELS[name]}
                            role="button"
                            selected={style.color === name}
                            theme={theme}
                            swatch={drawingHex(name, theme)}
                            onPress={() => update({ style: { color: name } })}
                        />
                    ))}
                </Group>
                {/* A text note has no lines. */}
                {drawing.tool === 'textNote' ? null : (
                    <>
                        <Group name="Width" theme={theme}>
                            {DRAWING_WIDTHS.map((width) =>
                                pick(`Width ${width}`, style.width === width, { style: { width } }, String(width))
                            )}
                        </Group>
                        <Group name="Line" theme={theme}>
                            {DRAWING_DASHES.map((dash) => pick(DRAWING_DASH_NAMES[dash], style.dash === dash, { style: { dash } }))}
                        </Group>
                    </>
                )}
                {choices ? (
                    <Group name={choices.name} theme={theme}>
                        {choices.choices.map(({ label, text, on, changes }) => pick(label, on, changes, text))}
                    </Group>
                ) : null}
                <Group name="Options" theme={theme}>
                    {drawingSwitches(drawing).map(({ label, short, on, changes }) => (
                        <Choice
                            key={label}
                            label={label}
                            words={short ?? label}
                            role="switch"
                            selected={on}
                            theme={theme}
                            onPress={() => update(changes)}
                        />
                    ))}
                    <Choice
                        label="Lock"
                        role="switch"
                        selected={drawing.locked}
                        theme={theme}
                        onPress={() => update({ locked: !drawing.locked })}
                    />
                </Group>
                {hasLevels(drawing) ? (
                    <Group name="Levels" theme={theme}>
                        {drawing.options.levels.map((level, index) => (
                            <Choice
                                key={`${level.ratio}-${index}`}
                                label={`Level ${ratioText(level.ratio)}`}
                                words={ratioText(level.ratio)}
                                role="switch"
                                selected={level.visible}
                                theme={theme}
                                onPress={() => update(levelToggled(drawing, index))}
                            />
                        ))}
                    </Group>
                ) : null}
            </ScrollView>
        </BottomSheet>
    );
}

const WRAPPED = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;

/** One kind of choice in a sheet: its name, then what there is to choose. */
function Group({ name, theme, children }: { name: string; theme: ChartTheme; children: ReactNode }): ReactNode {
    return (
        <View style={{ gap: 6 }}>
            <Text style={{ color: theme.muted, fontSize: 13, paddingHorizontal: 4 }}>{name}</Text>
            <View style={WRAPPED}>{children}</View>
        </View>
    );
}

/** A sheet from the bottom of the screen, which a press above it puts away. */
function BottomSheet(props: { title: string; visible: boolean; theme: ChartTheme; onClose: () => void; children: ReactNode }): ReactNode {
    const { title, visible, theme, onClose, children } = props;
    return (
        <Modal
            visible={visible}
            transparent
            animationType="slide"
            onRequestClose={onClose}
            supportedOrientations={['portrait', 'landscape']}
        >
            <Backdrop onPress={onClose} label={`Close: ${title}`} />
            <View
                accessibilityViewIsModal
                style={{
                    maxHeight: '75%',
                    backgroundColor: theme.panel,
                    borderTopLeftRadius: 16,
                    borderTopRightRadius: 16,
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 32
                }}
            >
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text accessibilityRole="header" style={{ flex: 1, color: theme.text, fontSize: 17, fontWeight: '700', padding: 4 }}>
                        {title}
                    </Text>
                    {/* The press above the sheet is out of a screen reader's reach while the sheet is open. */}
                    <ControlButton label="Done" theme={theme} onPress={onClose}>
                        <ControlText color={theme.accent}>Done</ControlText>
                    </ControlButton>
                </View>
                {children}
            </View>
        </Modal>
    );
}

function Backdrop({ onPress, label }: { onPress: () => void; label: string }): ReactNode {
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={{ flex: 1, backgroundColor: '#00000066' }}
        />
    );
}

function Choice(props: {
    label: string;
    /** What is written on it, where that is shorter than its name. */
    words?: string;
    role: 'button' | 'switch';
    selected: boolean;
    theme: ChartTheme;
    /** A color to show beside the words. */
    swatch?: string;
    onPress: () => void;
}): ReactNode {
    const { label, words = label, role, selected, theme, swatch, onPress } = props;
    return (
        <Pressable
            accessibilityRole={role}
            accessibilityLabel={label}
            accessibilityState={role === 'switch' ? { checked: selected } : { selected }}
            onPress={onPress}
            style={{
                minHeight: TOUCH_TARGET,
                minWidth: TOUCH_TARGET,
                paddingHorizontal: 14,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: selected ? theme.accent : theme.chipLine,
                backgroundColor: theme.bg
            }}
        >
            {swatch === undefined ? null : <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: swatch }} />}
            <ControlText color={selected ? theme.accent : theme.text}>{words}</ControlText>
        </Pressable>
    );
}

/** Asks for the text of a callout or a text note. Putting it away leaves the text as it was. */
function TextPrompt({
    session,
    theme,
    text,
    label
}: {
    session: TapeplotSession;
    theme: ChartTheme;
    text: string;
    label: string;
}): ReactNode {
    const [typed, setTyped] = useState(text);
    const end = (value: string | null): void => session.watch(session.endTextEdit(value));
    return (
        <Modal visible transparent animationType="fade" onRequestClose={() => end(null)} supportedOrientations={['portrait', 'landscape']}>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
                <Backdrop onPress={() => end(null)} label="Leave the text as it was" />
                <View accessibilityViewIsModal style={{ backgroundColor: theme.panel, padding: 16, gap: 8 }}>
                    <TextInput
                        autoFocus
                        multiline
                        maxLength={MAX_DRAWING_TEXT}
                        value={typed}
                        accessibilityLabel={label}
                        placeholder={label}
                        placeholderTextColor={theme.muted}
                        onChangeText={setTyped}
                        style={{ color: theme.text, backgroundColor: theme.bg, borderRadius: 8, padding: 12, fontSize: 16, minHeight: 80 }}
                    />
                    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                        <ControlButton label="Cancel" theme={theme} onPress={() => end(null)}>
                            <ControlText color={theme.text}>Cancel</ControlText>
                        </ControlButton>
                        <ControlButton label="Done" theme={theme} primary onPress={() => end(typed)}>
                            <ControlText color={theme.onAccent}>Done</ControlText>
                        </ControlButton>
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}
