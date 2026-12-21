import bpy

MODEL = r'C:\Users\Евгений\Documents\GitHub\rx8\public\mazda_rx8\sceneUpdated_withWheels and front rims QUALITY.gltf'

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=MODEL)

for name in ['Mesh_26', 'Mesh_26.001', 'Mesh_26.002']:
    obj = bpy.data.objects.get(name)
    if not obj or obj.type != 'MESH':
        continue
    print(f'SPLIT_START {name} vertices={len(obj.data.vertices)} polygons={len(obj.data.polygons)}')
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')
    print(f'SPLIT_DONE {name} objects={[item.name for item in bpy.context.selected_objects]}')
