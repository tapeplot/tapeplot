/**
 * Faces named after the story's, from faces this machine has, added to `fonts` (the page's or a worker's own) and
 * loaded. Space Grotesk's three weights are Helvetica Neue's; JetBrains Mono's four are Menlo's two, its regular face
 * standing for 400 to 600.
 */
export async function loadStandIns(fonts: FontFaceSet): Promise<void> {
    const faces = [
        new FontFace('Space Grotesk', 'local("HelveticaNeue")', { weight: '400' }),
        new FontFace('Space Grotesk', 'local("HelveticaNeue-Medium")', { weight: '500' }),
        new FontFace('Space Grotesk', 'local("HelveticaNeue-Bold")', { weight: '700' }),
        new FontFace('JetBrains Mono', 'local("Menlo-Regular")', { weight: '400 600' }),
        new FontFace('JetBrains Mono', 'local("Menlo-Bold")', { weight: '700' })
    ];
    for (const face of faces) fonts.add(face);
    await Promise.all(faces.map((face) => face.load()));
}
