import bmesh
import bpy
from mathutils import Vector

MODEL = r'C:\Users\Евгений\Documents\GitHub\rx8\public\mazda_rx8\sceneUpdated_withWheels and front rims QUALITY.gltf'
OUTPUT = r'C:\Users\Евгений\Documents\GitHub\rx8\public\mazda_rx8\rx8_simulator.gltf'

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=MODEL)


def world_center(obj):
    corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
    return sum(corners, Vector()) / 8


def split_by_x(obj):
    """Split the merged front tire object into left/right meshes without loose-part splitting."""
    result = []
    original_world = obj.matrix_world.copy()
    for side, keep_positive_x in [('posx', True), ('negx', False)]:
        clone = obj.copy()
        clone.data = obj.data.copy()
        clone.name = f'front_tire_{side}'
        bpy.context.collection.objects.link(clone)
        clone.matrix_world = original_world

        bm = bmesh.new()
        bm.from_mesh(clone.data)
        delete_faces = [face for face in bm.faces if (face.calc_center_median().x >= 0) != keep_positive_x]
        bmesh.ops.delete(bm, geom=delete_faces, context='FACES')
        bm.to_mesh(clone.data)
        bm.free()
        clone.data.update()
        result.append(clone)
    bpy.data.objects.remove(obj, do_unlink=True)
    return result


def preserve_parent(obj, parent):
    world_matrix = obj.matrix_world.copy()
    obj.parent = parent
    bpy.context.view_layer.update()
    # Convert the old world transform into the new parent's local space.
    obj.matrix_parent_inverse.identity()
    obj.matrix_local = parent.matrix_world.inverted() @ world_matrix


def empty(name, position, parent=None):
    item = bpy.data.objects.new(name, None)
    item.empty_display_type = 'PLAIN_AXES'
    bpy.context.collection.objects.link(item)
    if parent:
        item.parent = parent
        item.location = (0, 0, 0)
        item.rotation_euler = (0, 0, 0)
        item.scale = (1, 1, 1)
    else:
        item.location = position
    return item


merged_front = bpy.data.objects.get('Mesh_26')
if not merged_front:
    raise RuntimeError('Mesh_26 was not found')
front_tires = split_by_x(merged_front)

rims = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and any(
    material and material.name == 'metal.001' for material in obj.data.materials
)]
tires = [
    bpy.data.objects.get('Mesh_26.001'),
    bpy.data.objects.get('Mesh_26.002'),
]
tires = [obj for obj in tires if obj]

wheel_groups = {}
for part in rims + tires:
    center = world_center(part)
    axle = 'front' if center.y > 0 else 'rear'
    side = 'left' if center.x > 0 else 'right'
    key = f'{axle}_{side}'
    wheel_groups.setdefault(key, {'center': center, 'parts': []})['parts'].append(part)

for part in front_tires:
    side = 'left' if part.name.endswith('posx') else 'right'
    wheel_groups[f'front_{side}']['parts'].append(part)

wheel_groups = list(wheel_groups.values())

print('WHEEL_GROUPS_PRE', [
    ([obj.name for obj in group['parts']], tuple(round(v, 2) for v in group['center']))
    for group in wheel_groups
])
if len(wheel_groups) != 4:
    raise RuntimeError(f'Expected four wheel groups, got {len(wheel_groups)}')

for group in wheel_groups:
    center = group['center']
    front = center.y > 0
    side = 'left' if center.x > 0 else 'right'
    axle_name = f'{"front" if front else "rear"}_{side}'
    steer = empty(f'steer_{axle_name}', center) if front else None
    roll_parent = steer or None
    roll = empty(f'roll_{axle_name}', center, roll_parent)
    for part in group['parts']:
        preserve_parent(part, roll)

print('WHEEL_GROUPS', [(len(group['parts']), tuple(round(v, 2) for v in group['center'])) for group in wheel_groups])

bpy.ops.export_scene.gltf(
    filepath=OUTPUT,
    export_format='GLTF_SEPARATE',
    export_apply=True,
    export_materials='EXPORT',
)
print('EXPORT_DONE', OUTPUT)
