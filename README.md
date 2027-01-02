# AudioSplit Studio

**Séparez une musique en pistes, façonnez votre mix et exportez-le en WAV stéréo.**

[English](README.en.md) · [Guide des développeurs](README.dev.md) · [Dépôt GitHub](https://github.com/bm31kdev/audio-split)

## Installer AudioSplit Studio

1. Ouvrez la page [Téléchargements et versions](https://github.com/bm31kdev/audio-split/releases).
2. Téléchargez l’installateur Windows **`.exe`** associé à la version souhaitée.
3. Double-cliquez sur le fichier **`.exe`**, suivez les étapes affichées, puis lancez AudioSplit Studio depuis le raccourci créé dans le menu Démarrer.

Vous n’avez pas besoin de cloner le dépôt ni d’installer Python ou FFmpeg vous-même : l’installateur prépare automatiquement l’environnement nécessaire. Une connexion Internet est requise pour l’installation initiale et le téléchargement des modèles. Les modèles sont ensuite conservés localement. La version disponible et son installateur sont indiqués sur la page des versions.

Le numéro affiché sur la page des versions est celui de l’installateur ; les fonctionnalités peuvent varier selon la version téléchargée.

## Fonctionnalités

- **Séparation audio :** importez des fichiers MP3, WAV, FLAC, M4A ou OGG. Choisissez deux pistes (voix et accompagnement), une séparation détaillée (voix, batterie, basse et autres instruments) ou le mode expérimental à six pistes (voix, batterie, basse, guitare, piano et autres instruments).
- **Choix du calcul :** dans **Paramètres**, consultez les modèles Demucs déjà téléchargés, téléchargez-en d’autres avec leur taille indicative et suivez leur progression dans l’îlot dynamique. Seuls les modèles installés sont proposés pour les prochaines séparations. Choisissez aussi le mode automatique, un GPU NVIDIA compatible ou le CPU. Le mode six pistes est expérimental ; la guitare et le piano peuvent contenir des fuites d’autres instruments.
- **Mixage multipiste :** réglez volume, panoramique, sourdine et Solo ; ajoutez des effets et automatisez les réglages au fil du morceau.
- **Outils musicaux :** analyse du BPM et de la tonalité, réglage du tempo, transposition d’une piste et spatialisation 8D réglable, à écouter de préférence au casque.
- **Retouche et lissage :** relancez HTDemucs FT sur la source originale, comparez les versions avant/après par piste et choisissez une qualité recommandée (adaptée au CPU/GPU) ou maximale (plus lente). Le gain dépend du morceau. Le lissage reste réversible et réglable.
- **Projets locaux :** organisez les projets dans des dossiers, retrouvez-les par recherche, sauvegardez automatiquement le mix et importez ou exportez une archive complète.
- **Édition et export :** annulez ou rétablissez vos changements, utilisez les raccourcis clavier personnalisables (niveaux réglables : R entre 0 et 100 %, V entre 100 et 200 %, entre deux positions) et exportez un WAV stéréo PCM 16 bits.

## Raccourcis et édition de la timeline

Les raccourcis sont personnalisables dans le modal **Raccourcis clavier**. Une même touche ne peut pas être affectée à deux commandes.

- **Espace** lit ou met en pause ; **← / →** reculent ou avancent de 10 secondes ; **Maj + ← / →** font un saut de 30 secondes, sauf quand le curseur de lecture est ciblé, où ces touches étendent la sélection.
- **Début / Fin** vont aux limites de la sélection de la piste active. Sans sélection, elles vont au début ou à la fin de la timeline.
- **Ctrl + molette** zoome la piste sous le pointeur ; **↑ / ↓** zooment la piste active et **0** rétablit sa vue complète.
- **Ctrl + Z / Ctrl + Y** annulent ou rétablissent la dernière modification.
- Sur une poignée de sélection ou de fade, les flèches déplacent la borne de 0,1 seconde ; **Maj + flèche** utilise 0,01 seconde. **Début / Fin** atteignent les bornes permises.
- Les poignées de boucle sont aussi utilisables au clavier : flèches pour les déplacer de 0,1 seconde, **Maj + flèche** pour 0,01 seconde, **Début / Fin** pour les limites permises. **Entrée / Espace** sur la région de boucle lance la lecture à son début.
- **F2 / Suppr** renomment ou suppriment un marqueur quand son bouton est ciblé.

Les raccourcis globaux sont suspendus quand un champ de saisie, un curseur ou une fenêtre modale a le focus. Les commandes propres à un marqueur, comme F2 et Suppr, s’activent lorsque son bouton est ciblé. Les opérations de timeline enregistrent des métadonnées et conservent les buffers audio source. Les silences sont appliqués à une copie de lecture dérivée. Les projets peuvent conserver les sélections, marqueurs nommés, boucles, fades et silences.

La durée audio maximale reste de **15 minutes**. Une piste peut contenir au plus **10 000 plages de silence normalisées**.

## Fichiers et confidentialité

AudioSplit Studio traite les morceaux sur votre ordinateur et ne les envoie pas à un service cloud. Les projets et les fichiers audio locaux restent sur le PC. Vous pouvez choisir de conserver ou de supprimer les données locales lors de la désinstallation.

La taille maximale d’un fichier audio est de **512 Mio**, pour une durée maximale de **15 minutes**. Les modèles téléchargés sont conservés dans le cache local pour les utilisations suivantes.

Pour un problème ou une question, consultez les [issues du projet](https://github.com/bm31kdev/audio-split/issues). Pour contribuer au code, utilisez le [guide des développeurs](README.dev.md).
