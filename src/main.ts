import "./ui/styles/base.css";
import "./ui/styles/nodes.css";
import "./ui/styles/tools.css";
import "./ui/styles/modals.css";
import "./ui/styles/page.css";

const world = document.getElementById("world");
if (world) {
  world.setAttribute("data-rizoma", "2.0");
}
