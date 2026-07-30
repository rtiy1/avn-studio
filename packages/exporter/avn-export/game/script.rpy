# Auto-generated Ren'Py script

label start:
    $ affection_yuki = 0
    jump scene_n_s1

label scene_n_s1:
    scene assets/backgrounds/classroom.svg
    "夕阳把教室染成橘色，值日表在风里轻轻晃。"
    show yuki center normal
    yuki "……那个……今天放学，可以陪我去个地方吗？"
    "她攥着书包带，眼睛却看向窗外的天台方向。"
    jump scene_n_choice

label scene_n_choice:
    menu:
        "当然，一起去吧":
            $ affection_yuki += 1
            jump scene_n_s2
        "今天有点事，先回家了":
            jump scene_n_s2

label scene_n_s2:
    scene assets/backgrounds/rooftop.svg
    "傍晚的天台，风比想象中温柔。"
    show yuki center smile
    yuki "谢谢你今天……不管怎样，这句话我一定要在这里说。"
    jump scene_n_branch

label scene_n_branch:
    if affection_yuki >= 1:
        jump scene_n_end_good
    elif affection_yuki < 1:
        jump scene_n_end_normal

label scene_n_end_good:
    return

label scene_n_end_normal:
    return
