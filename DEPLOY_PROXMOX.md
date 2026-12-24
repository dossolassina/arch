# Guide de Déploiement Docker sur Proxmox

Ce guide vous permet de déployer facilement **Arch** dans un conteneur Docker hébergé sur une VM ou un conteneur LXC Proxmox.

---

## 1. Prérequis sur Proxmox
1. Avoir un serveur Proxmox (LXC ou VM Debian/Ubuntu) avec **Docker** et **Docker Compose** installés.
2. Cloner ou copier le projet Arch sur votre serveur Proxmox (par exemple dans `/opt/arch`).

---

## 2. Lancement rapide avec Docker Compose

Placez-vous dans le dossier du projet contenant `docker-compose.yml` et lancez :

```bash
docker compose up -d --build
```

L'application est immédiatement accessible sur le port **`80`** de votre serveur Proxmox (ex: `http://<IP_PROXMOX_OU_CONTAINER>`).

---

## 3. Sécurité et Persistance Totale des Données (100% Anti-Perte)

Le fichier `docker-compose.yml` utilise un montage de type *bind mount* (`./data:/app/data`). 
Cela signifie que tous vos documents, l'arborescence physique (`data/uploads/...`), la base de données SQLite (`arch.db`) et les logos sont directement écrits dans le dossier `./data` de votre hôte Proxmox (par exemple `/opt/arch/data`).

- **Protection :** Vos données sont 100% à l'abri. Vous pouvez effectuer des `docker compose down`, des `docker compose pull` ou des mises à jour majeures de l'application sans jamais risquer de perdre vos fichiers ou vos archives.
- **Stockage personnalisé :** Si vous souhaitez stocker les données sur un autre disque Proxmox (ex: ZFS ou NFS), il vous suffit de modifier le chemin dans `docker-compose.yml` :
  ```yaml
  volumes:
    - /mnt/pve/votre-stockage/arch-data:/app/data
  ```

---

## 4. Commandes Utiles

- **Voir les logs en temps réel :**
  ```bash
  docker compose logs -f
  ```
- **Mettre à jour l'application en toute sécurité :**
  ```bash
  git pull
  docker compose up -d --build
  ```
- **Arrêter l'application :**
  ```bash
  docker compose stop
  ```

---

## 5. Compte Administrateur par défaut

Lors de la première connexion à l'application, utilisez les identifiants du compte Super Administrateur ci-dessous :

- **Identifiant :** `administrateur`
- **Mot de passe :** `administrateur` *(modifiable via la variable d'environnement `ADMIN_DEFAULT_PASSWORD` ou depuis l'interface d'administration après connexion)*

---

## 6. Mise à jour sécurisée sans perte de données (avec sauvegarde automatique)

Utilisez ce script pour sauvegarder le dossier `data/`, récupérer la dernière version depuis GitHub sans conflit et restaurer vos données existantes avant de redémarrer le conteneur :

```bash
cd /opt/arch
docker compose down
BACKUP="/opt/arch_data_backup_$(date +%Y%m%d_%H%M%S)"
cp -a data "$BACKUP"
git fetch origin
git reset --hard origin/main
rm -rf data && cp -a "$BACKUP" data
docker compose up -d --build
```

