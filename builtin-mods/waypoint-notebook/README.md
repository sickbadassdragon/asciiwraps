# Waypoint Notebook

A script mod for keeping your own waypoints: as many as you like, sorted into groups. It shows things
and changes no game code. It is not in the app's download; get it under **Browse mods**.

## What it does

- **Save:** **Save here** in the **My waypoints** panel, or right-click the World map or Local map and
  choose **Add to my waypoints**.
- **Show:** your waypoints appear on the World map, Local map, minimap and compass. The **Mine** button
  on the World map hides them.
- **Edit:** click one to rename it, give it a colour, icon or group, or remove it. Groups can be folded
  or hidden from the maps. New waypoints go in the group marked "new here".
- **Panel:** drag it by its title bar. Alt+M shrinks or opens it.
- **Backup:** **export** copies everything to the clipboard; **import** adds a backup back.
- A waypoint saved on another realm is listed but not drawn on the maps.

## Share links

Click a waypoint, press **Share** and paste the link to a friend. The link holds the name, region,
spot in whole metres, realm, colour and icon, and the character name the app adds. It opens a page
with a map of the spot and a button that adds it to their notebook. The app asks before adding it.

The mod's manifest declares the fields (`share`). `on-share.js` runs when a link is accepted, even
with the game closed, and leaves the waypoint in the mod's storage; the mod moves it into the list.
Sharing works only with the signed copy. See [share links](../../docs/making-mods/share-links.md).

## Saved data

All on this PC.

- Waypoints, groups and panel settings are in the game page's `localStorage` (`myWaypoints`,
  `myWaypointGroups`, `myWaypointGroupTarget`, `myWaypointsShow`, `myWaypointCollapsed`, `wpMin`,
  `wpPanelPos`). Deleting the mod does not erase them.
- Accepted links wait in the mod's own storage (`shared:...`) until they are in the list.

It reads your region and position from the [mod API](../../docs/making-mods/api.md), and the game's
maps and compass from the page to place its markers.
