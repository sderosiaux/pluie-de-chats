<p align="center">
  <a href="https://sderosiaux.github.io/pluie-de-chats/"><img src="public/arcade/titre.webp" width="480" alt="Pluie de Chats"></a>
</p>

<h3 align="center">Il pleut des chatons. Tu as un vaisseau, trois vies et une supernova.</h3>

<p align="center">
  <a href="https://sderosiaux.github.io/pluie-de-chats/"><strong>▶ JOUER MAINTENANT</strong></a><br>
  <sub>Dans le navigateur, sur téléphone ou ordi. Rien à installer, pas de compte.</sub>
</p>

<p align="center">
  <a href="https://sderosiaux.github.io/pluie-de-chats/"><img src="docs/images/en-vol.gif" width="100%" alt="Le vaisseau attrape des chatons entre les bombes, puis déclenche la supernova"></a>
</p>

Rattrape les chatons avant qu'ils sortent de l'écran. Un seul t'échappe et tu perds une vie. Pareil si tu te manges une bombe ou un drone. Enchaîne les sauvetages et ton score grimpe jusqu'à ×5.

Toutes les trois vagues, un boss débarque avec sa couronne et ses bombes. Quand ça déborde de partout, touche l'écran : **NOVA !** Tous les chats sont sauvés d'un coup, les bombes et les drones explosent, et le boss perd la moitié de sa vie.

<p align="center">
  <img src="docs/images/nova-prete.webp" width="24%" alt="La jauge est pleine, NOVA s'affiche au-dessus du vaisseau">
  <img src="docs/images/nova-explosion.webp" width="24%" alt="La supernova explose et sauve tous les chats à l'écran">
  <img src="docs/images/boss.webp" width="24%" alt="Un boss couronné largue ses bombes au milieu des chatons">
  <img src="docs/images/armurerie.webp" width="24%" alt="L'armurerie et ses quatre armes">
</p>

## Les commandes

Le vaisseau tire tout seul. Toi, tu pilotes.

| | Téléphone | Souris | Clavier |
|---|---|---|---|
| Piloter | Glisse le doigt, plutôt sous le chat pour bien le voir | Bouge la souris | Flèches, ZQSD ou WASD |
| NOVA ! | Touche brièvement l'écran | Clic | Espace |
| Armurerie | Le canon, en haut à droite | Le canon, en haut à droite | B |
| Pause | Le bouton pause | Le bouton pause | Échap ou P |

## L'arsenal

Les pièces gagnées en vol paient tes armes, et tu les gardes d'une partie à l'autre.

| <img src="public/arcade/cannon.png" width="120" alt=""> | <img src="public/arcade/spread.png" width="120" alt=""> | <img src="public/arcade/laser.png" width="120" alt=""> | <img src="public/arcade/rocket.png" width="120" alt=""> |
|:---:|:---:|:---:|:---:|
| **Canon à ions** | **Triple feu** | **Laser plasma** | **Missiles** |
| Tire vite, droit devant | Trois tirs en éventail | Transperce toute la colonne | Suivent leur cible et explosent en zone |

<p align="center">
  <a href="https://sderosiaux.github.io/pluie-de-chats/"><img src="docs/images/village.webp" width="100%" alt="Combat de boss au-dessus du village, sur grand écran"></a>
</p>

Il faut un navigateur avec WebGL 2. Ton record, tes pièces et tes armes restent dans ce navigateur.

## Bidouiller

```bash
npm install
npm run dev
```

`npm run mobile` sert le jeu sur ton réseau local, port 4180, pour l'essayer sur un vrai téléphone.
