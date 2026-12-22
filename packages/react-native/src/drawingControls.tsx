import type { DrawingTool } from '@tapeplot/core';
import { DRAWING_TOOLS, DRAWING_TOOL_NAMES, MAX_DRAWING_TEXT } from '@tapeplot/core/internal';
import type { ChartTheme } from '@tapeplot/web';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { ControlButton, ControlText, TOUCH_TARGET } from './controls';
import { useChartTheme, type ThemeChoice } from './look';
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
 * A row of controls for drawing on the chart: the tool sheet, undo and redo, and what can be done with the selected drawing. It
 * also asks for a callout's text when the chart wants one. In a `ScrollView`, give that `keyboardShouldPersistTaps="handled"`, or the
 * first tap on the buttons under the text only puts the keyboard away.
 */
export function DrawingToolbar({ session, theme: choice, tools }: DrawingToolbarProps): ReactNode {
    const theme = useChartTheme(choice);
    const [choosing, setChoosing] = useState(false);
    const { chart, textEdit } = useTapeplotSnapshot(session);
    const tool = chart?.tool ?? null;
    const selected = chart !== null && chart.selection !== null;
    const button = (label: string, disabled: boolean, onPress: () => void): ReactNode => (
        <ControlButton label={label} theme={theme} disabled={disabled} onPress={onPress}>
            <ControlText color={theme.text}>{label}</ControlText>
        </ControlButton>
    );
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', backgroundColor: theme.bg, paddingHorizontal: 6 }}>
            <ControlButton
                label={tool === null ? 'Draw' : `Drawing: ${DRAWING_TOOL_NAMES[tool]}. Stop`}
                theme={theme}
                disabled={chart === null}
                selected={tool !== null}
                onPress={() => (tool === null ? setChoosing(true) : session.watch(session.dispatch({ type: 'armTool', tool: null })))}
            >
                <ControlText color={tool === null ? theme.text : theme.accent}>
                    {tool === null ? 'Draw' : `${DRAWING_TOOL_NAMES[tool]} ✕`}
                </ControlText>
            </ControlButton>
            {button('Undo', !chart?.canUndo, () => session.watch(session.dispatch({ type: 'undo' })))}
            {button('Redo', !chart?.canRedo, () => session.watch(session.dispatch({ type: 'redo' })))}
            {selected ? button('Copy', false, () => session.watch(session.duplicateSelection())) : null}
            {selected ? button('Delete', false, () => session.watch(session.removeSelection())) : null}
            <DrawingSheet
                session={session}
                theme={theme}
                visible={choosing}
                onClose={() => setChoosing(false)}
                {...(tools ? { tools } : {})}
            />
            {textEdit ? <CalloutPrompt session={session} theme={theme} text={textEdit.text} /> : null}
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
        <Modal
            visible={visible}
            transparent
            animationType="slide"
            onRequestClose={onClose}
            supportedOrientations={['portrait', 'landscape']}
        >
            <Backdrop onPress={onClose} label="Close the drawing tools" />
            <View
                accessibilityViewIsModal
                style={{
                    maxHeight: '75%',
                    backgroundColor: theme.panel,
                    borderTopLeftRadius: 16,
                    borderTopRightRadius: 16,
                    padding: 16,
                    paddingBottom: 32
                }}
            >
                <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 17, fontWeight: '700', padding: 4 }}>
                    Drawing tools
                </Text>
                <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 }}>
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
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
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

function Choice(props: { label: string; role: 'button' | 'switch'; selected: boolean; theme: ChartTheme; onPress: () => void }): ReactNode {
    const { label, role, selected, theme, onPress } = props;
    return (
        <Pressable
            accessibilityRole={role}
            accessibilityLabel={label}
            accessibilityState={role === 'switch' ? { checked: selected } : { selected }}
            onPress={onPress}
            style={{
                minHeight: TOUCH_TARGET,
                paddingHorizontal: 14,
                justifyContent: 'center',
                borderRadius: 10,
                borderWidth: 1,
                borderColor: selected ? theme.accent : theme.chipLine,
                backgroundColor: theme.bg
            }}
        >
            <ControlText color={selected ? theme.accent : theme.text}>{label}</ControlText>
        </Pressable>
    );
}

/** Asks for a callout's text. Putting it away leaves the text as it was. */
function CalloutPrompt({ session, theme, text }: { session: TapeplotSession; theme: ChartTheme; text: string }): ReactNode {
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
                        accessibilityLabel="Callout text"
                        placeholder="Callout text"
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
